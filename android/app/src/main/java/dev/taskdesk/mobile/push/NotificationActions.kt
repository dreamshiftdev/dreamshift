package dev.taskdesk.mobile.push

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import dev.taskdesk.mobile.Drafts
import dev.taskdesk.mobile.OutboxRules
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.SavedServers
import dev.taskdesk.mobile.ServerFiles
import dev.taskdesk.mobile.TextOutbox
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.SendKeys
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The buttons of a notification (the iPhone's categories, server push.ts categoryOf): `td-ask-option` answers the open
 * card with its first option (the agent's recommendation), `td-done` archives the task; every task's card has Reply (typed
 * right in the notification, answering its open card like the reply box) and Remind in 1 hour. Runs without opening the app.
 */
class NotificationActions : BroadcastReceiver() {
    companion object {
        const val ANSWER = "dev.taskdesk.mobile.ANSWER"
        const val ARCHIVE = "dev.taskdesk.mobile.ARCHIVE"
        const val REPLY = "dev.taskdesk.mobile.REPLY"
        const val REMIND = "dev.taskdesk.mobile.REMIND"
        /** The RemoteInput key of Reply's text. */
        const val REPLY_TEXT = "reply"
        const val TASK = "taskId"
        const val ASK = "askId"
        const val TEXT = "answer"
        /** The saved server that sent the notification (docs/multi-server-push.md); null from an older server. */
        const val SID = "sid"

        /** The time a typed reply is compared with the chat by (`after` of TextOutbox.Item), an extra of the buttons. */
        const val AFTER = "after"

        /** The push's `chatAt`, Dreamshift's time of the chat's newest event. A server not updated yet sends none: then
         *  when the notification came (this phone's clock). */
        fun after(chatAt: String?, cameAt: Long): Double = chatAt?.toDoubleOrNull() ?: cameAt.toDouble()

        /** The button's call on `api`. ANSWER and REPLY without text do nothing. */
        suspend fun perform(ctx: Context, api: Api, action: String?, taskId: String, askId: String?, answer: String?, typed: String?, after: Double, server: String?) {
            when (action) {
                ANSWER -> api.reply(taskId, answer ?: return, askId = askId)
                ARCHIVE -> api.action(taskId, "archive")
                REPLY -> {
                    if (typed.isNullOrEmpty()) return
                    deliver(ctx, api, taskId, typed, askId, after, server)
                }
                REMIND -> api.action(taskId, "remind", mapOf("until" to System.currentTimeMillis() + 3_600_000))
            }
        }

        /** A typed reply, kept like one from the chat (Store.reply): without an answer it waits as "Not sent"
         *  (TextOutbox) and goes out again by itself; a refusal puts its text into the reply box. `server`: the saved
         *  server that sent the notification; when it is not the current one, both go into its own saved files.
         *  Throws what the send threw. */
        suspend fun deliver(ctx: Context, api: Api, taskId: String, text: String, askId: String?, after: Double, server: String?) {
            TextOutbox.init(ctx)
            val id = server ?: SavedServers.current(ctx)
            val item = TextOutbox.Item(
                id = UUID.randomUUID().toString(), taskId = taskId, text = text, askId = askId, key = SendKeys.fresh(),
                at = System.currentTimeMillis(), after = after, server = id,
            )
            // Asked each time: the person can switch to or from that server while the send runs.
            fun isCurrent() = id == SavedServers.current(ctx)
            // The sending server's outbox, wherever it is now: the loaded one, or the one in its folder.
            fun save(change: (List<TextOutbox.Item>) -> List<TextOutbox.Item>) {
                if (isCurrent()) TextOutbox.update(change) else ServerFiles.changeOutbox(ctx, id!!, change)
            }
            // Kept before the send: if Android ends the app meanwhile, the message comes back as "Not sent".
            save { it + item }
            try {
                api.reply(taskId, text, askId = askId, key = item.key)
                save { list -> list.filterNot { it.id == item.id } }
            } catch (e: Exception) {
                if (e is CancellationException) throw e
                if (TextOutbox.noAnswer(e)) {
                    val failed = item.copy(state = OutboxRules.State.FAILED.id, error = e.message, failedAt = System.currentTimeMillis())
                    save { list -> list.map { if (it.id == item.id) failed else it } }
                } else {
                    save { list -> list.filterNot { it.id == item.id } }
                    if (isCurrent()) Drafts.restore(ctx, taskId, text) else ServerFiles.restoreReply(ctx, id!!, taskId, text)
                }
                throw e
            }
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        val taskId = intent.getStringExtra(TASK) ?: return
        // The server that sent it, with its own address and token (not the current one's).
        val sid = intent.getStringExtra(SID)
        val pairing = (if (sid != null) SavedServers.pairing(context, sid) else Pairing.load(context)) ?: return
        val after = intent.getDoubleExtra(AFTER, System.currentTimeMillis().toDouble())
        val typed = if (intent.action == REPLY) RemoteInput.getResultsFromIntent(intent)?.getCharSequence(REPLY_TEXT)?.toString()?.trim() else null
        val done = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            val result = runCatching {
                perform(context, Api(pairing), intent.action, taskId, intent.getStringExtra(ASK), intent.getStringExtra(TEXT), typed, after, sid)
            }
            withContext(Dispatchers.Main) {
                // The notification goes either way after Reply (it would spin on); a reply that did not go out waits in
                // the chat (deliver).
                if (result.isSuccess || intent.action == REPLY) NotificationManagerCompat.from(context).cancel(Push.tag(sid, taskId), 1)
                if (result.isFailure) {
                    val why = result.exceptionOrNull()?.message ?: dev.taskdesk.mobile.tr("Did not go through.")
                    Toast.makeText(context, if (!typed.isNullOrEmpty()) dev.taskdesk.mobile.tr("Not sent: {why} Your reply waits in the chat.", "why" to why) else why, Toast.LENGTH_LONG).show()
                }
            }
            done.finish()
        }
    }
}
