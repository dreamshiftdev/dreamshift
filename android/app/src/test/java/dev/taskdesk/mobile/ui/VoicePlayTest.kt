package dev.taskdesk.mobile.ui

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** VoicePlayState must clear player on dispose, release players prepared after dispose, and survive prepare errors. */
class VoicePlayTest {
    @Test
    fun `dispose clears player and releases late-prepared players without crashing on prepare error`() = runBlocking {
        val events = mutableListOf<String>()
        val gate = CompletableDeferred<String>()
        val late = VoicePlayState(
            prepare = { gate.await() },
            start = { events += "start:$it" },
            pause = { events += "pause:$it" },
            release = { events += "release:$it" },
        )
        late.toggle(this)
        late.dispose()
        gate.complete("mp1")
        assertNull(late.player)
        assertFalse(late.playing)
        assertFalse(late.loading)

        val normal = VoicePlayState(
            prepare = { "mp2" },
            start = { events += "start:$it" },
            pause = { events += "pause:$it" },
            release = { events += "release:$it" },
        )
        normal.toggle(this)
        kotlinx.coroutines.yield()
        normal.dispose()
        // A tap after dispose must be ignored rather than touching a released MediaPlayer.
        normal.toggle(this)
        assertNull(normal.player)
        assertFalse(normal.playing)

        val broken = VoicePlayState<String>(
            prepare = { error("corrupt wav") },
            start = { events += "start:$it" },
            pause = { events += "pause:$it" },
            release = { events += "release:$it" },
        )
        broken.toggle(this)
        kotlinx.coroutines.yield()
        assertNull(broken.player)
        assertFalse(broken.loading)
        assertEquals(listOf("start:mp2", "release:mp2"), events)
    }
}
