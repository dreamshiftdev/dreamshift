package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What a yes to a connector request allows (GrantScope.kt): every case of web/grantscope.cases.json in every
 *  language, the same cases as web/grantscope.test.ts and ios/DreamshiftTests/GrantScopeTests.swift. */
class GrantScopeTest {
    private fun dict(lang: String): Map<String, String> {
        if (lang == "en") return emptyMap()
        val dir = listOf(File("src/main/assets/i18n"), File("app/src/main/assets/i18n")).first { it.isDirectory }
        return dir.listFiles { f -> f.name.startsWith("$lang-") && f.name.endsWith(".json") }!!.flatMap { I18n.parse(it.readText()).entries }.associate { it.key to it.value }
    }

    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("grantscope.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 4)
        val langs = listOf("en", "de", "es", "fr")
        val dicts = langs.associateWith(::dict)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            val (key, vars) = GrantScope.of(o["mode"]!!.jsonPrimitive.content, o["account"]!!.jsonPrimitive.content, o["minutes"]!!.jsonPrimitive.int)
            assertEquals(name, o["key"]!!.jsonPrimitive.content, key)
            for (lang in langs) assertEquals("$name ($lang)", o[lang]!!.jsonPrimitive.content, translate(Lang(lang), key, dicts.getValue(lang), *vars))
        }
    }
}
