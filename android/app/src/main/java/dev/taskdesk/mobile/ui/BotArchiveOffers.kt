package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.BotArchives
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.BotArchiveOffer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * Archived chats an earlier Bot handover left with the former owner (GET /api/bots/archives): every Bot's on the Bots
 * tab, one Bot's (`botId`) at the top of its chat. Nothing left behind: no space.
 */
@Composable
fun BotArchiveOffers(api: Api, offline: Boolean, nameOf: (String) -> String, modifier: Modifier = Modifier, botId: String? = null, onTaken: () -> Unit = {}) {
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var all by remember { mutableStateOf<List<BotArchiveOffer>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    // An older server has no such call: nothing to show.
    suspend fun load() {
        try { all = api.botArchives() } catch (e: CancellationException) { throw e } catch (_: Exception) { }
    }
    LaunchedEffect(botId, offline) { if (!offline) load() }
    val rows = if (botId == null) all else all.filter { it.bot == botId }
    if (rows.isEmpty() && error == null) return
    fun answer(action: String, token: String) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                all = api.answerBotArchives(action, token)
                if (action == "accept") onTaken()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message
                load()
            } finally { busy = false }
        }
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        rows.forEach { row ->
            Column(
                Modifier.fillMaxWidth().background(p.surface, RoundedCornerShape(10.dp)).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(BotArchives.text(row, nameOf(row.other)), style = MaterialTheme.typography.bodyMedium, color = p.ink)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    BotArchives.actions(row).forEach { action ->
                        if (action == "offer" || action == "accept")
                            Button(onClick = { answer(action, row.token) }, enabled = !busy && !offline) { Text(BotArchives.label(row, action)) }
                        else OutlinedButton(onClick = { answer(action, row.token) }, enabled = !busy && !offline) { Text(BotArchives.label(row, action)) }
                    }
                    if (busy) ShimmerMark(size = 16.dp)
                }
            }
        }
        error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.danger) }
    }
}
