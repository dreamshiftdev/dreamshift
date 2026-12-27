package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotArchiveOffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The archived chats an earlier Bot handover left behind (BotArchives): what each side can do and reads. */
class BotArchivesTest {
    private fun offer(state: String, count: Int = 18) = BotArchiveOffer("t", "b", "🔭 Scout", "bob", count, state)

    @Test fun eachSideHasItsOwnButtons() {
        assertEquals(listOf("offer"), BotArchives.actions(offer("available")))
        assertEquals(listOf("cancel"), BotArchives.actions(offer("sent")))
        assertEquals(listOf("accept", "decline"), BotArchives.actions(offer("incoming")))
        assertEquals(emptyList<String>(), BotArchives.actions(offer("later")))
        assertEquals("Take it over", BotArchives.label(offer("incoming", 1), "accept"))
        assertEquals("Take them", BotArchives.label(offer("incoming"), "accept"))
    }

    @Test fun theTextNamesPersonBotAndCount() {
        for (state in listOf("available", "sent", "incoming")) for (count in listOf(1, 18)) {
            val text = BotArchives.text(offer(state, count), "Bob")
            assertTrue(text, "Bob" in text && "🔭 Scout" in text && "$count" in text)
            assertFalse(text, "{" in text)
        }
    }
}
