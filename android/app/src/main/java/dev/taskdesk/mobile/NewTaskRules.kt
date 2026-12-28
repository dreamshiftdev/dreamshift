package dev.taskdesk.mobile

/** A new task shown before Dreamshift has it (ios NewTaskView `pendingTask`, web NewSession.tsx). Pure, tested. */
object NewTaskRules {
    private val random = java.security.SecureRandom()

    /** The task's id, picked by the app: 8 hex digits like the server's own (store.ts isTaskId). */
    fun newId(): String = "%08x".format(random.nextInt())

    /** What an empty New task opens with (web/newdraft.ts `openDraft`): the first new task that did not start in that
     *  project (any one without a project), and the ones left waiting. A start that fails later joins the list and never
     *  replaces the text being typed. */
    fun <T> take(waiting: List<T>, project: String?, projectOf: (T) -> String?): Pair<T, List<T>>? {
        val i = waiting.indexOfFirst { project == null || projectOf(it) == project }
        return if (i < 0) null else waiting[i] to waiting.filterIndexed { j, _ -> j != i }
    }

    /** New task closed without Start after it took this waiting draft: what waits again (iPhone WaitingDraft.back,
     *  #3123), with the text, files, folder and computer the box holds then, its error and project kept. A cleared box
     *  drops it. */
    fun back(took: Store.Shared, text: String, files: List<android.net.Uri>, folder: String?, place: String?): Store.Shared? {
        val t = text.trim()
        return if (t.isEmpty() && files.isEmpty()) null else took.copy(text = t, uris = files, folder = folder, place = place)
    }

    /** Where a New chat runs: the draft's place, else the last chat's, while it is in the list; while the list is not
     *  loaded (or empty) the draft's own; else the default place, else the first. null: none (the server's default).
     *  One rule on every app: web/draftplace.cases.json (web/newdraft.ts draftPlace, iPhone DraftPlace.pick). */
    fun place(picked: String?, last: String?, places: List<Pair<String, Boolean>>): String? {
        if (places.isEmpty()) return picked
        val want = picked ?: last
        if (want != null && places.any { it.first == want }) return want
        return (places.firstOrNull { it.second } ?: places.first()).first
    }

    /** The place a start keeps when it comes back under New chat (Undo, a failed start): the one it started on,
     *  incognito none. The reopened draft holds it as its own pick. web/draftplace.cases.json `undo` (web undoPlace,
     *  iPhone DraftPlace.undo). */
    fun undoPlace(place: String?, incognito: Boolean): String? = place?.takeIf { !incognito && it.isNotBlank() }

    private val IMAGE_REF = Regex("""\[image[ \u00A0]#\d+]""", RegexOption.IGNORE_CASE)
    private val SPACES = Regex("""[ \t]+""")

    /** The list's title until Dreamshift names it: the first non-empty line without image chips, at most 80 characters. */
    fun title(text: String): String {
        val first = text.replace(IMAGE_REF, " ").lineSequence()
            .map { it.replace(SPACES, " ").trim() }
            .firstOrNull { it.isNotEmpty() }
            .orEmpty()
        return when {
            first.isEmpty() -> tr("New chat")
            first.length > 80 -> first.take(77) + "…"
            else -> first
        }
    }

    /** How long a task this phone started counts as "still starting" for a 404 (the create call's longest wait, 30 s,
     *  and room for a slow node start). */
    const val STARTING_GRACE_MS = 120_000L

    /**
     * A 404 ("No such chat") for a task this phone just started is not an error: the app opens the chat with its own
     * id at once, so a read or a call can reach the server before its create did (#1106). It counts as "not there yet";
     * the next poll reads it. `startedAt`: when this phone started each of its new tasks (ms).
     */
    fun notYet(code: Int, id: String?, startedAt: Map<String, Long>, now: Long): Boolean =
        code == 404 && id != null && startedAt[id]?.let { now - it in 0 until STARTING_GRACE_MS } == true

    /** Whether the open chat may be read from the server now: not while its POST /api/tasks is still in flight. */
    fun canRead(id: String?, starting: Set<String>): Boolean = id != null && id !in starting

    /** The error line after a read that worked: an error an earlier read put there (`fromRead`) goes; one of an
     *  action (a send, a swipe) stays until the next one. */
    fun afterGoodRead(shown: String?, fromRead: String?): String? = if (shown != null && shown == fromRead) null else shown
}
