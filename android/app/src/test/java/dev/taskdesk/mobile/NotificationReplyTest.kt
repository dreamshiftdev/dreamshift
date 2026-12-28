package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.SendKeys
import dev.taskdesk.mobile.push.NotificationActions
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** A reply typed in a notification (NotificationActions.deliver) is not lost when it cannot be sent. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NotificationReplyTest {
    private val ctx get() = RuntimeEnvironment.getApplication()
    private var server: LocalHttpStub? = null

    @Before fun setUp() {
        SendKeys.resetForTest()
        TextOutbox.reload(ctx)
        TextOutbox.clear()
        Drafts.set(ctx, "t1", "")
    }

    @After fun tearDown() {
        server?.stop()
        server = null
        SendKeys.resetForTest()
    }

    private fun api(action: LocalHttpStub.Action): Api {
        val s = LocalHttpStub { action }
        server = s
        return Api(Pairing("127.0.0.1", s.port, "a".repeat(32)))
    }

    private val refused = LocalHttpStub.Action.Reply(409, mapOf("Content-Type" to "application/json"), """{"error":"This chat is closed."}""")

    private fun send(api: Api, serverId: String? = null) = runBlocking {
        runCatching { NotificationActions.deliver(ctx, api, "t1", "Deploy tomorrow", askId = "a1", after = 5_000.0, server = serverId) }
    }

    @Test fun aReplyWithoutAnAnswerStaysInTheChatAsNotSent() {
        assertTrue(send(api(LocalHttpStub.Action.Drop)).isFailure)
        val item = TextOutbox.forTask("t1").single()
        assertEquals("Deploy tomorrow", item.text)
        assertEquals("a1", item.askId)
        assertEquals(5_000.0, item.after, 0.0)
        assertTrue(item.failed)
        assertEquals("", Drafts.get(ctx, "t1"))
    }

    @Test fun aRefusedReplyGoesIntoTheReplyBox() {
        assertTrue(send(api(refused)).isFailure)
        assertTrue(TextOutbox.forTask("t1").isEmpty())
        assertEquals("Deploy tomorrow", Drafts.get(ctx, "t1"))
    }

    @Test fun anotherServersReplyWaitsInThatServersOutbox() {
        ServerFiles.stash(ctx, "server-a")
        send(api(LocalHttpStub.Action.Drop), serverId = "server-a")
        assertTrue(TextOutbox.items.value.isEmpty())

        ServerFiles.restore(ctx, "server-a")
        TextOutbox.reload(ctx)
        val item = TextOutbox.forTask("t1").single()
        assertEquals("server-a", item.server)
        assertTrue(item.failed)
    }

    @Test fun theChatsTimeComesFromThePush() {
        assertEquals(5_000.0, NotificationActions.after("5000", cameAt = 9_000), 0.0)
        // A server that is not updated yet sends none: when the notification came.
        assertEquals(9_000.0, NotificationActions.after(null, cameAt = 9_000), 0.0)
    }
}
