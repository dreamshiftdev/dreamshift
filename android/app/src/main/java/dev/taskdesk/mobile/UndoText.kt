package dev.taskdesk.mobile

/**
 * Texts of the toast's Undo steps, as the web's (web/undo.ts quote, web/imagerefs.ts clip): every toast that names a
 * chat, a vault or a to-do quotes it the same way. The `clip` cases of web/undo.cases.json run in NewChatUndoTest.
 */
object UndoText {
    /** A short quote of a title for the toast (web/undo.ts quote): “Fix the login page”; never half an emoji. */
    fun quote(s: String?, max: Int = 40): String {
        val t = (s ?: "").replace(Regex("\\s+"), " ").trim()
        if (t.isEmpty()) return "it" // i18n-ignore: as the web's quote
        return if (t.length <= max) "“$t”" else "“${clip(t, max - 1)}…”"
    }

    /** The first `max` chars, never half an emoji: the web's clip (web/imagerefs.ts), the `clip` cases of
     *  web/undo.cases.json. */
    fun clip(s: String, max: Int): String {
        if (s.length <= max) return s
        return s.take(if (max > 0 && s[max - 1].isHighSurrogate()) max - 1 else max)
    }
}
