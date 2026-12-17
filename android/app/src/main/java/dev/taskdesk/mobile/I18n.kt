package dev.taskdesk.mobile

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive

// The app's language, the same per-person setting the web uses (`language` in /api/me, web/i18n.ts): English, German or Spanish.
// English text is the key; each language lives in assets/i18n/<lang>-*.json (one file per area, merged at start).
// Call tr("Settings") for every text a person reads; tr("Hi {name}", "name" to n) fills {marks}.
// A key may carry a context after "##" when one English word needs two translations: tr("Archive##verb").
// scripts/i18n-phone-scan.mjs lists text that does not go through tr(); web/i18n-phone.test.ts runs it.
// tr() reads Compose state, so a language change draws every screen again.

enum class Lang(val code: String, val native: String) {
    EN("en", "English"),
    DE("de", "Deutsch"),
    ES("es", "Español"),
}

object I18n {
    private const val KEY = "taskdesk-lang"
    var lang by mutableStateOf(Lang.EN)
        private set
    var dicts: Map<Lang, Map<String, String>> = emptyMap()
        private set
    val german: Map<String, String> get() = dicts[Lang.DE].orEmpty()
    val spanish: Map<String, String> get() = dicts[Lang.ES].orEmpty()

    /** At start: the saved language and every assets/i18n/<lang>-*.json. */
    fun init(ctx: Context) {
        val prefs = ctx.getSharedPreferences("i18n", Context.MODE_PRIVATE)
        lang = langOf(prefs.getString(KEY, null))
        val all = ctx.assets.list("i18n").orEmpty()
        fun load(prefix: String): Map<String, String> =
            all.filter { it.startsWith(prefix) && it.endsWith(".json") }
                .fold(mutableMapOf()) { acc, f -> acc.apply { putAll(parse(ctx.assets.open("i18n/$f").bufferedReader().use { it.readText() })) } }
        dicts = mapOf(
            Lang.DE to load("de-"),
            Lang.ES to load("es-"),
        )
    }

    /** The language from the server (/api/me) or the person's pick in Settings › App › Language. */
    fun set(ctx: Context, code: String?) {
        val next = langOf(code)
        ctx.getSharedPreferences("i18n", Context.MODE_PRIVATE).edit().putString(KEY, next.code).apply()
        if (next != lang) lang = next
    }

    fun langOf(code: String?): Lang = Lang.entries.firstOrNull { it.code == code } ?: Lang.EN

    /** One dictionary file: {"English": "Translation", …}. */
    fun parse(text: String): Map<String, String> =
        (Json.parseToJsonElement(text) as JsonObject).mapValues { it.value.jsonPrimitive.content }

    /** The locale for dates and numbers in the app's language. */
    val locale: java.util.Locale get() = when (lang) {
        Lang.DE -> java.util.Locale.GERMANY
        Lang.ES -> java.util.Locale.forLanguageTag("es-ES")
        Lang.EN -> java.util.Locale.UK
    }
}

/** The English part of a key ("Archive##verb" → "Archive"). */
fun englishOf(key: String): String = key.substringBefore("##")

private val PLACE_DE = mapOf("server" to "Server", "computer" to "Computer", "Windows PC" to "Windows-PC", "Linux computer" to "Linux-Computer", "Android phone" to "Android-Handy", "iPhone" to "iPhone", "iPad" to "iPad")
private val PLACE_ES = mapOf("server" to "Servidor", "computer" to "ordenador", "Windows PC" to "PC con Windows", "Linux computer" to "ordenador Linux", "Android phone" to "móvil Android", "iPhone" to "iPhone", "iPad" to "iPad")

/** A server or device default name generated in English ("Max's server", "Alex's MacBook Pro") as the app names it
 *  in `lang` ("Max' Server", "MacBook Pro de Alex"); any other text unchanged. */
fun placeTextIn(lang: Lang, s: String): String {
    if (lang == Lang.EN) return s
    val at = s.indexOf("'s ")
    if (at <= 0) return s
    val name = s.substring(0, at)
    var rest = s.substring(at + 3)
    if (rest.isEmpty()) return s
    var suffix = ""
    val m = Regex("^(.*) \\((\\d+)\\)$").matchEntire(rest)
    if (m != null) {
        rest = m.groupValues[1]
        suffix = " (" + m.groupValues[2] + ")"
    }
    return if (lang == Lang.DE) {
        val last = name.last().lowercaseChar()
        val poss = if (last == 's' || last == 'ß' || last == 'x' || last == 'z') "'" else "s"
        name + poss + " " + (PLACE_DE[rest] ?: rest) + suffix
    } else {
        val model = PLACE_ES[rest] ?: rest
        val cap = model.length >= 2 && model[0].isLowerCase() && model[1].isLowerCase()
        (if (cap) model.replaceFirstChar { it.uppercaseChar() } else model) + " de " + name + suffix
    }
}

/** Pure: the text of `key` in `lang` with its {marks} filled (tested in I18nTest). */
fun translate(lang: Lang, key: String, dict: Map<String, String>, vararg vars: Pair<String, Any?>): String {
    if (lang != Lang.EN && key == "{name}'s server") {
        val name = vars.firstOrNull { it.first == "name" }?.second
        if (name != null) return placeTextIn(lang, "$name's server")
    }
    var text = if (lang != Lang.EN) dict[key] ?: englishOf(key) else englishOf(key)
    for ((k, v) in vars) {
        val value = if (lang != Lang.EN && k == "place") placeTextIn(lang, v.toString()) else v.toString()
        text = text.replace("{$k}", value)
    }
    return text
}

/** The text of `key` in the app's language, with its {marks} filled. */
fun tr(key: String, vararg vars: Pair<String, Any?>): String = translate(I18n.lang, key, I18n.dicts[I18n.lang].orEmpty(), *vars)
