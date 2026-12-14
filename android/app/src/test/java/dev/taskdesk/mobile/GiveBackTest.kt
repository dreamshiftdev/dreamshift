package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of web/giveback.cases.json (the test resources include web/), the cases web/giveback.test.ts and
 *  ios/TaskdeskTests/GiveBackTests.swift run too. */
class GiveBackTest {
    private val cases = Json.parseToJsonElement(javaClass.classLoader!!.getResource("giveback.cases.json")!!.readText()).jsonObject

    @Test
    fun asksCases() {
        val list = cases["asks"]!!.jsonArray
        assertTrue(list.isNotEmpty())
        for (c in list) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val me = o["me"].let { if (it == null || it is JsonNull) null else it.jsonPrimitive.content }
            val backFor = o["backFor"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(name, o["want"]!!.jsonPrimitive.boolean, GiveBack.asks(backFor, me))
        }
    }

    @Test
    fun joinCases() {
        val list = cases["join"]!!.jsonArray
        assertTrue(list.isNotEmpty())
        for (c in list) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val texts = o["texts"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(name, o["want"]!!.jsonPrimitive.content, GiveBack.join(texts, o["draft"]!!.jsonPrimitive.content))
        }
    }
}
