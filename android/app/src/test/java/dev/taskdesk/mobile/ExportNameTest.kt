package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/exportname.cases.json (the test resources include web/), the cases web/exportmd.test.ts and
 *  ios/TaskdeskTests/ExportNameTests.swift run too. */
class ExportNameTest {
    @Test
    fun everyCase() {
        val file = Json.parseToJsonElement(javaClass.classLoader!!.getResource("exportname.cases.json")!!.readText()).jsonObject
        val list = file["cases"]!!.jsonArray
        assertTrue(list.size > 10)
        for (c in list) {
            val o = c.jsonObject
            val title = o["title"]!!.jsonPrimitive.content
            assertEquals(title, o["name"]!!.jsonPrimitive.content, ExportName.of(title))
        }
    }
}
