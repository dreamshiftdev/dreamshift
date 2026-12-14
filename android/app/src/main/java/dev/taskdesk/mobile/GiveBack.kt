package dev.taskdesk.mobile

/**
 * Stop gives queued messages back (#3032, server/giveback.ts): a message no agent read leaves the chat, and the first
 * of its writer's devices with the task open takes the text back into the reply box. The rule of web/giveback.ts,
 * web/giveback.cases.json, run by the web, the iPhone (GiveBack.swift) and this app (GiveBackTest). Unlike
 * `Drafts.merge` it adds a text the box already holds: Taskdesk gives each text once.
 */
object GiveBack {
    /** A file a returned text names is already on Taskdesk: the reply box holds it under this scheme, not uploaded again. */
    const val FILE_SCHEME = "taskdesk-file"

    /** Whether this device's person has text waiting on the task (a single-user Taskdesk has no person: ""). */
    fun asks(backFor: List<String>, me: String?): Boolean = (me ?: "") in backFor

    /** The reply box after texts come back: oldest first, a blank line between, in front of what the box holds. */
    fun join(texts: List<String>, draft: String): String {
        val text = texts.map { it.trim() }.filter { it.isNotEmpty() }.joinToString("\n\n")
        if (text.isEmpty()) return draft
        return if (draft.isBlank()) text else "$text\n\n$draft"
    }
}
