package dev.taskdesk.mobile

/**
 * Android's Settings as a plain list: the profile entry, the root's groups and sections in their order, and for the
 * pages Profile, Tasks and replies, Dictation, Maintenance, Updates and system, AI models, Connectors, Passwords and keys,
 * Your computer, Environments and Usage and costs their group titles and row labels in order (the rows built here so far). web/settings.cases.json
 * is the spec (the same Settings on web, iPhone and Android; web/settingstree.ts and ios/Taskdesk/SettingsTree.swift keep
 * their own list); SettingsTreeTest checks this one against the spec's "android" entries. The screens read their headers
 * and labels from here (ui/SettingsScreen.kt walks `groups` and `sectionsIn`, the pages take `Profile.NAME`, …), so a
 * change in the spec fails the test until the app follows. Labels are English tr() keys, translated where they show.
 * Runtime conditions (the demo, a single computer, a paired computer) may hide an entry, never move or rename it.
 */
object SettingsTree {
    data class Section(val id: String, val label: String, val group: String) {
        /** The tr() key of the label: the label itself, or with a context where its plain English key means something
         *  else elsewhere ("Dictation" the section, as the web's `labelKey` in web/settingstree.ts). */
        val key: String get() = if (id == "voice") "Dictation##settings section" else label
    }
    data class Group(val title: String, val rows: List<String>)

    /** The profile card at the top of Settings: the page's title and the line below the name. */
    val profile = Section("profile", "Profile", "")
    const val PROFILE_SUB = "Profile and notifications"

    val groups = listOf("Preferences", "AI", "Access", "Devices", "Taskdesk")

    val sections = listOf(
        Section("behavior", "Tasks and replies", "Preferences"),
        Section("voice", "Dictation", "Preferences"),
        Section("accounts", "AI models", "AI"),
        Section("connectors", "Connectors", "Access"),
        Section("passwords", "Passwords and keys", "Access"),
        Section("mac", "Your computer", "Devices"),
        Section("places", "Environments", "Devices"),
        Section("general", "Updates and system", "Taskdesk"),
        Section("usage", "Usage and costs", "Taskdesk"),
        Section("care", "Maintenance", "Taskdesk"),
    )

    fun section(id: String): Section = sections.first { it.id == id }
    fun sectionsIn(group: String): List<Section> = sections.filter { it.group == group }

    /** Settings › Profile (ProfilePage). */
    object Profile {
        const val NAME = "Your name"
        const val PICTURE = "Profile picture"
        const val SIGNED_IN_AS = "Signed in as"
        const val LANGUAGE = "Language"
        const val NAMES_IN_APP_LANGUAGE = "Task names in the app's language"
        const val NOTIFICATIONS = "Notifications"
        const val REACHES = "What reaches this device"
        val groups = listOf(
            Group("", listOf(NAME, PICTURE, SIGNED_IN_AS, LANGUAGE, NAMES_IN_APP_LANGUAGE)),
            Group(NOTIFICATIONS, listOf(NOTIFICATIONS)),
            Group(REACHES, emptyList()),
        )
    }

    /** Settings › Tasks and replies (BehaviorPage). */
    object Behavior {
        const val TASK_LIST = "Task list"
        const val SORT_URGENCY = "Sort by urgency"
        const val NEXT_TASK = "Open the next task after a decision"
        const val WORKING_SEPARATELY = "Working tasks in their own tab"
        const val SHOW_BOTS = "Show Bots"
        const val ONLY_MINE = "Only my tasks"
        const val AGENTS = "Agents"
        const val DEFAULT_FOLDER = "Default folder"
        const val SAME_TASK = "Follow-ups in the same task"
        const val INPUT = "Input"
        const val VOICE_INPUT = "Voice input"
        const val OPEN_LINKS = "Open links in"
        const val THIS_DEVICE = "This device"
        const val FULL_WIDTH = "Chat full width on a wide screen"
        const val HAPTICS = "Haptics"
        const val QUICK_LINK = "Quick link"
        const val ADVANCED = "Advanced"
        const val QUIET_FYI = "Scheduled runs decide what needs you"
        const val COMPACT = "Compact long chats at"
        val groups = listOf(
            Group(TASK_LIST, listOf(SORT_URGENCY, NEXT_TASK, WORKING_SEPARATELY, SHOW_BOTS, ONLY_MINE)),
            Group(AGENTS, listOf(DEFAULT_FOLDER, SAME_TASK)),
            Group(INPUT, listOf(VOICE_INPUT, OPEN_LINKS)),
            Group(THIS_DEVICE, listOf(FULL_WIDTH, HAPTICS, QUICK_LINK)),
            Group(ADVANCED, listOf(QUIET_FYI, COMPACT)),
        )
    }

    /** Settings › Dictation (VoicePage). */
    object Voice {
        const val TRANSCRIBE_WITH = "Speech service"
        const val TEST = "Test dictation"
        const val LANGUAGES = "Languages"
        const val LIVE_TEXT = "Live text"
        const val DICTIONARY = "Your dictionary"
        const val SNIPPETS = "Your snippets"
        val groups = listOf(
            Group("", listOf(TRANSCRIBE_WITH, TEST, LANGUAGES, LIVE_TEXT)),
            Group(DICTIONARY, emptyList()),
            Group(SNIPPETS, emptyList()),
        )
    }

    /** Settings › Maintenance (CarePage). */
    object Care {
        const val HEALTHY = "Automatic repairs"
        const val UPDATES = "Updates"
        const val NIGHTLY = "Nightly check-up"
        const val LAST_NIGHTLY = "Last check-up"
        const val BUG_REPORTS = "Bug reports"
        const val REPORT = "Report a bug or share an idea"
        const val SHOW_REPORTS = "Show all reported bugs"
        const val FAILURES = "Failures, last 7 days"
        const val SHOW_FAILURES = "Show all failures"
        const val ADVANCED = "Advanced"
        const val REPAIR = "Repair failures at once"
        const val REPORT_PROBLEMS = "Send problems to the Taskdesk team"
        const val GITHUB = "GitHub"
        const val OFFER_REPORT = "Offer a report when Taskdesk hits an error"
        val groups = listOf(
            Group(HEALTHY, listOf(UPDATES, NIGHTLY, LAST_NIGHTLY)),
            Group(BUG_REPORTS, listOf(REPORT, SHOW_REPORTS)),
            Group(FAILURES, listOf(SHOW_FAILURES)),
            Group(ADVANCED, listOf(REPAIR, REPORT_PROBLEMS, GITHUB, OFFER_REPORT)),
        )
    }

    /** Settings › Updates and system (ServerPage). */
    object General {
        const val UPDATES = "Updates"
        const val SERVER = "Server"
        const val ADDRESS = "Address"
        const val YOUR_SERVERS = "Your servers"
        const val UPDATE_SETTINGS = "Update settings"
        const val HELP = "Help"
        const val WELCOME_TOUR = "Welcome tour"
        const val PRIVACY = "Privacy policy"
        val groups = listOf(
            Group("", listOf(UPDATES)),
            Group(SERVER, listOf(ADDRESS, YOUR_SERVERS)),
            Group(UPDATE_SETTINGS, emptyList()),
            Group(HELP, listOf(WELCOME_TOUR, PRIVACY)),
        )
    }

    /** Settings › AI models (AiModelsPage). */
    object Accounts {
        const val ADD_PROVIDER = "Add provider"
        const val PREFERRED_MODEL = "Preferred AI model"
        const val AUTOMATIC_PREFERS = "Automatic choice prefers"
        const val SUBSCRIPTION_ORDER = "Priority of usage of subscriptions"
        const val CLAUDE = "Claude"
        val groups = listOf(
            Group("", listOf(ADD_PROVIDER, PREFERRED_MODEL, AUTOMATIC_PREFERS, SUBSCRIPTION_ORDER)),
            Group(CLAUDE, emptyList()),
        )
    }

    /** Settings › Connectors (ConnectorsScreen). */
    object Connectors {
        const val NEEDS_YOU = "Needs you"
        const val CONNECTED = "Connected"
        const val KEYS = "Keys and tokens"
        const val CONNECT_SERVICE = "Connect a service"
        // The phone's own blocks (approvals happen on the phone): connectors at the level "Asks you".
        const val ASKS_ACCESS = "Asks for access"
        const val ACCESS_NOW = "Account access now"
        const val ASK_CONNECTORS = "Connectors that ask you"
        const val EARLIER = "Earlier"
        const val EARLIER_ACCESSES = "Earlier accesses"
        val groups = listOf(
            Group(NEEDS_YOU, emptyList()),
            Group(CONNECTED, listOf(KEYS)),
            Group(CONNECT_SERVICE, emptyList()),
            Group(ASKS_ACCESS, emptyList()),
            Group(ACCESS_NOW, emptyList()),
            Group(ASK_CONNECTORS, emptyList()),
            Group(EARLIER, listOf(EARLIER_ACCESSES)),
        )
    }

    /** Settings › Passwords and keys (ProtectedScreen). */
    object Passwords {
        const val VAULTS = "Your vaults"
        const val CONNECTED_MANAGERS = "Connected password managers"
        const val CONNECT_MANAGER = "Connect a password manager"
        // The phone's own blocks: website logins and SMS codes approved here, and the phone's own autofill service.
        const val ASKS_LOGIN = "Asks for a website login"
        const val LOGINS_NOW = "Website logins now"
        const val ASKS_SMS = "Asks for an SMS code"
        const val SMS_CODES = "SMS codes"
        const val FILL_OTHER_APPS = "Fill in other apps"
        const val NEW_VAULT = "New vault"
        const val IMPORT = "Import"
        const val DEVICES = "Your devices"
        const val PHONE = "Phone"
        const val COMPUTERS = "Computers"
        const val COPY_IN = "Copy a connected vault in"
        val groups = listOf(
            Group(VAULTS, listOf(NEW_VAULT, IMPORT)),
            Group(DEVICES, listOf(PHONE, COMPUTERS)),
            Group(COPY_IN, emptyList()),
            Group(CONNECTED_MANAGERS, emptyList()),
            Group(CONNECT_MANAGER, emptyList()),
            Group(ASKS_LOGIN, emptyList()),
            Group(LOGINS_NOW, emptyList()),
            Group(ASKS_SMS, emptyList()),
            Group(SMS_CODES, emptyList()),
            Group(FILL_OTHER_APPS, emptyList()),
        )
    }

    /** Settings › Your computer (ComputerScreen). */
    object Mac {
        const val WHERE_TASKS_RUN = "Where tasks run"
        const val CLOSING = "Closing your computer? Move its tasks here first"
        const val SECURITY = "Security"
        const val RUN_WITHOUT_ASKING = "Run on my computer without asking"
        const val APPROVE_FIRST = "Approve commands first"
        const val APPROVAL_LASTS = "One approval lasts"
        const val WEBSITE_LOGINS = "Website logins"
        // The phone's own blocks: the computer's requests this phone approves, and the accesses open now.
        const val ASKS = "Asks for your computer"
        const val ACCESS_NOW = "Computer access now"
        const val HISTORY = "Command history"
        const val IMPORT = "Import from your computer"
        const val USE_MAC = "Use my computer for tasks"
        const val TASKS_AT_ONCE = "Tasks on my computer at once"
        const val RETRY_ON_COMPUTER = "Retry failed browser steps on my computer"
        const val YOUR_CHROME = "Your Chrome"
        val groups = listOf(
            Group("", listOf(IMPORT)),
            Group(WHERE_TASKS_RUN, listOf(USE_MAC, TASKS_AT_ONCE, RETRY_ON_COMPUTER, CLOSING)),
            Group(SECURITY, listOf(RUN_WITHOUT_ASKING, APPROVE_FIRST, APPROVAL_LASTS, YOUR_CHROME, WEBSITE_LOGINS)),
            Group(ASKS, emptyList()),
            Group(ACCESS_NOW, emptyList()),
            Group(HISTORY, emptyList()),
        )
    }

    /** Settings › Environments (DevicesScreen). */
    object Places {
        const val ADD_ENVIRONMENT = "Add environment"
        const val NETWORK = "Taskdesk network"
        const val ADD_PHONE = "Add a phone"
        const val ADD_COMPUTER = "Add a computer"
        const val DEVICES = "Devices on the network"
        const val SHARED_LINKS = "Shared links"
        val groups = listOf(
            Group("", listOf(ADD_ENVIRONMENT)),
            Group(NETWORK, listOf(ADD_PHONE, ADD_COMPUTER)),
            Group(DEVICES, emptyList()),
            Group(SHARED_LINKS, emptyList()),
        )
    }

    /** Settings › Usage and costs (UsageReportScreen). */
    object Usage {
        const val LIMITS = "Limits"
        const val PER_DAY = "Per day"
        const val PER_PERSON = "Per person"
        const val SUBSCRIPTIONS = "Subscriptions"
        const val PAID_PER_USE = "Pay-per-use costs"
        const val TOP_TASKS = "Most expensive tasks"
        const val DETAILS = "Details"
        const val PER_KIND = "Per kind"
        const val PER_CATEGORY = "Per category"
        const val WHY_FAST = "Why the limits fill fast"
        const val COST_PARTS = "What the cost pays for"
        val groups = listOf(
            Group(LIMITS, emptyList()),
            Group(PER_DAY, emptyList()),
            Group(PER_PERSON, emptyList()),
            Group(SUBSCRIPTIONS, emptyList()),
            Group(PAID_PER_USE, emptyList()),
            Group(TOP_TASKS, emptyList()),
            Group(DETAILS, listOf(PER_KIND, PER_CATEGORY, WHY_FAST, COST_PARTS)),
        )
    }

    /** The pages with a spec, by the spec's page id. */
    val pages: Map<String, List<Group>> = mapOf(
        "profile" to Profile.groups,
        "behavior" to Behavior.groups,
        "voice" to Voice.groups,
        "care" to Care.groups,
        "general" to General.groups,
        "accounts" to Accounts.groups,
        "connectors" to Connectors.groups,
        "passwords" to Passwords.groups,
        "mac" to Mac.groups,
        "places" to Places.groups,
        "usage" to Usage.groups,
    )

    /** Every English key of the tree (the test checks each has German). */
    val keys: Set<String> get() = buildSet {
        add(profile.label); add(PROFILE_SUB); addAll(groups); sections.forEach { add(it.key) }
        pages.values.flatten().forEach { g -> if (g.title.isNotEmpty()) add(g.title); addAll(g.rows) }
    }
}
