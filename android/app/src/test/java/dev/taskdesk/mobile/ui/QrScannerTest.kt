package dev.taskdesk.mobile.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** Leaving QrScanner before ProcessCameraProvider resolves must not bind the camera or use the shut-down worker. */
class QrScannerTest {
    @Test
    fun `early dispose skips camera bind and normal dispose unbinds once`() {
        val events = mutableListOf<String>()
        val early = QrCameraSession<String>(
            bind = { events += "bind:$it" },
            unbind = { events += "unbind:$it" },
            shutdown = { events += "shutdown" },
        )
        early.dispose()
        early.onProvider("cam1")
        assertEquals(listOf("shutdown"), events)

        events.clear()
        val normal = QrCameraSession<String>(
            bind = { events += "bind:$it" },
            unbind = { events += "unbind:$it" },
            shutdown = { events += "shutdown" },
        )
        normal.onProvider("cam2")
        normal.dispose()
        normal.dispose()
        assertEquals(listOf("bind:cam2", "unbind:cam2", "shutdown"), events)
    }
}
