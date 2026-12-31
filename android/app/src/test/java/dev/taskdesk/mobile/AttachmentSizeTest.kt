package dev.taskdesk.mobile

import java.io.ByteArrayInputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AttachmentSizeTest {
    @Test fun readsAtMostOneBytePastTheAttachmentLimit() {
        val atLimit = byteArrayOf(1, 2, 3, 4)
        assertArrayEquals(atLimit, Attachments.readUpload(ByteArrayInputStream(atLimit), 4))

        val oversized = ByteArrayInputStream(ByteArray(20))
        assertNull(Attachments.readUpload(oversized, 4))
        assertEquals(15, oversized.available())
    }
}
