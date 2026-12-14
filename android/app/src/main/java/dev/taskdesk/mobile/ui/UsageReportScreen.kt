package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.taskdesk.mobile.UsageRules
import dev.taskdesk.mobile.api.UsageSummary

/** Settings › AI cost of the web (web/Usage.tsx) on the phone: what you pay (plans + pay per use), by provider, per day
 *  (stacked by provider), per person (admins on a shared server: who worked when, tokens per day) and per task, from GET /api/usage (read only; the split
 *  comes from the server's `costSplit`). Picking a Claude account's plan stays on the web. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun UsageReportScreen(
    /** days 7 or 30, or a month `YYYY-MM` (then days is 0). */
    load: suspend (days: Int, month: String?) -> UsageSummary,
    onBack: () -> Unit,
    onOpenTask: (String) -> Unit,
    /** "Limits are on AI providers ›": Settings › AI providers. */
    onLimits: (() -> Unit)? = null,
    /** The people of the server (their colour and picture in Per person). */
    people: Map<String, dev.taskdesk.mobile.api.PersonItem> = emptyMap(),
) {
    val p = LocalPalette.current
    var days by rememberSaveable { mutableIntStateOf(30) }
    var month by rememberSaveable { mutableStateOf(UsageRules.monthOf()) }
    var s by remember { mutableStateOf<UsageSummary?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var valueOpen by rememberSaveable { mutableStateOf(false) }
    var allTasks by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(days, month) {
        runCatching { load(days, if (days == 0) month else null) }
            .onSuccess { s = it; error = null }
            .onFailure { error = it.message ?: tr("Could not load the usage.") }
    }
    val U = dev.taskdesk.mobile.SettingsTree.Usage
    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(tr(dev.taskdesk.mobile.SettingsTree.section("usage").key), fontWeight = FontWeight.SemiBold) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        LazyColumn(Modifier.padding(pad).fillMaxSize()) {
            item {
                Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = days == 7, onClick = { days = 7 }, label = { Text(tr("{n} days", "n" to 7)) })
                    FilterChip(selected = days == 30, onClick = { days = 30 }, label = { Text(tr("{n} days", "n" to 30)) })
                    FilterChip(selected = days == 0, onClick = { days = 0 }, label = { Text(tr("Month")) })
                }
            }
            if (days == 0) item { MonthStepper(month) { month = it } }
            error?.let { e -> item { Text(e, color = p.danger, modifier = Modifier.padding(16.dp)) } }
            val sum = s
            if (sum == null) {
                if (error == null) item { Text(tr("Loading…"), color = p.inkFaint, modifier = Modifier.padding(16.dp)) }
                return@LazyColumn
            }
            // The spec's blocks (web/settings.cases.json "usage"): What you pay, By provider, Per day, Per person, Per task.
            item {
                val notes = UsageRules.planNotes(sum)
                Section(tr(U.WHAT_YOU_PAY), note = notes.takeIf { it.isNotEmpty() }?.joinToString(" "), warn = true) {
                    Text(UsageRules.money(sum.total.paid), style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold, color = p.ink)
                    Text(tr("Plans {plans} + pay per use {perUse}", "plans" to UsageRules.money(sum.total.subscriptions), "perUse" to UsageRules.money(sum.total.perUse)), color = p.ink)
                    Row(Modifier.clickable { valueOpen = !valueOpen }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(tr("Value at API prices"), color = p.inkMuted, style = MaterialTheme.typography.bodyMedium)
                        Text(if (valueOpen) " ▾" else " ▸", color = p.inkMuted) // i18n-ignore: a fold arrow
                    }
                    if (valueOpen) Text(tr("At pay-per-token API prices this work would cost {cost}.", "cost" to UsageRules.money(sum.total.cost)), color = p.ink, style = MaterialTheme.typography.bodyMedium)
                }
            }
            if (sum.providers.isNotEmpty()) item {
                Section(tr(U.BY_PROVIDER)) { sum.providers.forEach { ProviderLine(it, UsageRules.planUnknown(sum, it.kind)) } }
            }
            // Per day, Per person and Per task show the work in one measure (plan calls at API prices, pay per use as
            // paid): a plan's fee is the same every day and would say nothing about the day.
            if (sum.perDay.sumOf { it.cost } > 0) item {
                Section(tr(U.PER_DAY), note = tr("Plans count at API prices here, so each day shows how much was done; pay per use counts as paid.")) { DayChart(sum) }
            }
            val perPerson = UsageRules.people(sum)
            if (perPerson.isNotEmpty()) item {
                if (UsageRules.whoWhen(sum)) Section(tr(U.PER_PERSON), note = tr("Who worked when: the darker a day, the more tokens. On the right each person's tokens and their work at API prices.")) { PeopleDays(sum, perPerson, people) }
                else Section(tr(U.PER_PERSON)) { perPerson.forEach { ShareLine(it) } }
            }
            val tasks = UsageRules.tasks(sum, allTasks)
            if (tasks.isNotEmpty()) item {
                Section(tr(U.PER_TASK)) {
                    tasks.forEach { t -> ShareLine(t, if (t.id.contains(":")) null else ({ onOpenTask(t.id) })) }
                    if (UsageRules.tasks(sum, true).size > UsageRules.TASKS_FIRST) TextButton(onClick = { allTasks = !allTasks }) {
                        Text(if (allTasks) tr("Show less") else tr("Show more"), color = p.inkMuted)
                    }
                }
            }
            item {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (onLimits != null) Text(tr("Limits are on AI providers ›"), color = p.inkMuted, modifier = Modifier.clickable(onClick = onLimits).padding(vertical = 6.dp))
                    if (sum.otherAgents.isNotEmpty()) Text(tr("Not counted: {agents}. They report no usage.", "agents" to sum.otherAgents.joinToString(", ")), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
            }
        }
    }
}

@Composable
private fun MonthStepper(month: String, set: (String) -> Unit) {
    val p = LocalPalette.current
    val now = UsageRules.monthOf()
    Row(Modifier.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = { set(UsageRules.shiftMonth(month, -1)) }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, tr("Previous month")) }
        Text(UsageRules.monthName(month), color = p.ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(150.dp))
        IconButton(onClick = { set(UsageRules.shiftMonth(month, 1)) }, enabled = month < now) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, tr("Next month")) }
        Spacer(Modifier.weight(1f))
        if (month != now) TextButton(onClick = { set(now) }) { Text(tr("This month"), color = p.inkMuted) }
    }
}

@Composable
private fun Section(title: String, note: String? = null, warn: Boolean = false, content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Text(title, style = MaterialTheme.typography.labelLarge, color = p.inkFaint, modifier = Modifier.padding(start = 16.dp, top = 20.dp, bottom = 6.dp))
    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        content()
        note?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = if (warn) p.warn else p.inkFaint) }
    }
}

/** A thin share bar in a colour. */
@Composable
private fun ShareBar(share: Double, color: Color, modifier: Modifier = Modifier) {
    val p = LocalPalette.current
    Box(modifier.height(4.dp).background(p.surfaceStrong, RoundedCornerShape(2.dp))) {
        Box(Modifier.fillMaxWidth(share.toFloat().coerceIn(0f, 1f)).height(4.dp).background(color, RoundedCornerShape(2.dp)))
    }
}

/** One provider: its logo, name, how it is paid and its cost; a thin bar of its share under them. No second line of text. */
@Composable
private fun ProviderLine(pv: UsageSummary.Provider, unknown: Boolean) {
    val p = LocalPalette.current
    val label = tr("{share} of what you pay", "share" to UsageRules.pct(pv.share))
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = "${pv.label}, ${UsageRules.paidAs(pv)}, ${UsageRules.cost(pv)}, $label" }, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(28.dp).background(p.surfaceStrong, RoundedCornerShape(7.dp)), contentAlignment = Alignment.Center) { ProviderLogo(pv.kind, 16) }
        Column(Modifier.padding(start = 10.dp).weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(pv.label, color = p.ink, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                Text(UsageRules.paidAs(pv), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = p.inkMuted, maxLines = 1,
                    modifier = Modifier.padding(start = 6.dp).background(p.surfaceStrong, RoundedCornerShape(50)).padding(horizontal = 7.dp, vertical = 2.dp))
                Spacer(Modifier.weight(1f))
                if (unknown) Text(tr("Plan unknown"), style = MaterialTheme.typography.labelSmall, color = p.warn, modifier = Modifier.padding(end = 8.dp))
                Text(UsageRules.cost(pv), color = p.ink, fontWeight = FontWeight.SemiBold)
            }
            if (pv.paidAs != "local") ShareBar(pv.share, providerColor(pv.kind), Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun ShareLine(r: UsageSummary.Share, onClick: (() -> Unit)? = null) {
    val p = LocalPalette.current
    Column {
        Row(Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(r.label, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            ShareBar(r.share, p.inkMuted, Modifier.padding(horizontal = 10.dp).width(64.dp))
            Text(UsageRules.money(r.cost), color = p.ink, fontWeight = FontWeight.SemiBold)
        }
        HorizontalDivider(color = p.line)
    }
}

/** One bar per day, stacked by provider (biggest at the bottom); no axis, a few day numbers under it. */
@Composable
private fun DayChart(s: UsageSummary) {
    val p = LocalPalette.current
    // 10 % headroom: the tallest day never touches the top.
    val max = (s.perDay.maxOfOrNull { it.cost }?.takeIf { it > 0 } ?: 1.0) * 1.1
    val order = s.providers.map { it.kind }
    val dense = s.perDay.size > 14
    Row(Modifier.fillMaxWidth().height(120.dp), horizontalArrangement = Arrangement.spacedBy(if (dense) 2.dp else 5.dp), verticalAlignment = Alignment.Bottom) {
        s.perDay.forEachIndexed { i, d ->
            Column(Modifier.weight(1f).fillMaxHeight().clearAndSetSemantics { contentDescription = UsageRules.dayText(d, s) }, horizontalAlignment = Alignment.CenterHorizontally) {
                Column(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.Bottom) {
                    val f = (d.cost / max).toFloat().coerceIn(0f, 1f)
                    if (f > 0f) Column(Modifier.fillMaxWidth().fillMaxHeight(f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        // Top to bottom: the smallest provider first, so the biggest sits on the baseline.
                        order.reversed().forEach { k ->
                            val v = d.byProvider[k] ?: 0.0
                            if (v > 0) Box(Modifier.fillMaxWidth().weight(v.toFloat()).background(providerColor(k)))
                        }
                    }
                }
                val n = d.day.takeLast(2).toIntOrNull() ?: 0
                // Two digits are wider than a dense bar: drawn past it, never cut to one.
                Text(if (!dense || n == 1 || n % 7 == 1 || i == s.perDay.size - 1) "$n" else " ", fontSize = 9.sp, color = p.inkFaint, maxLines = 1, softWrap = false,
                    modifier = Modifier.wrapContentWidth(Alignment.CenterHorizontally, unbounded = true))
            }
        }
    }
}

/** Who worked when (web `PeopleDays`): per person a line with their picture, name, tokens and work, and under it a cell
 *  per day of the period in the person's colour, the stronger the more tokens that day (one scale for everyone, so rows
 *  compare by eye; today outlined); the day numbers at the bottom. The phone is too narrow for the web's name column
 *  beside 30 cells, so the cells get the full width. Each cell reads out its day for TalkBack. */
@Composable
private fun PeopleDays(s: UsageSummary, rows: List<UsageSummary.Share>, people: Map<String, dev.taskdesk.mobile.api.PersonItem>) {
    val p = LocalPalette.current
    val max = UsageRules.tokenMax(s)
    val gap = if (s.perDay.size > 14) 2.dp else 3.dp
    val today = UsageRules.today()
    Column(Modifier.fillMaxWidth().semantics { contentDescription = tr("Tokens per person and day") }, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        rows.forEach { r ->
            val own = people[r.id]
            val hex = if (r.id == "unknown") null else UsageRules.personHex(r.id, own?.color)
            val color = hex?.let { runCatching { Color(android.graphics.Color.parseColor(it)) }.getOrNull() } ?: p.inkMuted
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Row(Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = "${r.label}, ${UsageRules.personText(s, r)}" }, verticalAlignment = Alignment.CenterVertically) {
                    OwnerBadge(dev.taskdesk.mobile.api.PersonItem(r.id, r.label, hex, own?.avatar), showName = false)
                    Text(r.label, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp).weight(1f))
                    Text(UsageRules.tokens(r.tokens), color = p.ink, fontWeight = FontWeight.SemiBold)
                    Text(UsageRules.money(r.cost), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(start = 6.dp))
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(gap)) {
                    s.perDay.forEach { d ->
                        val n = d.tokensByPerson?.get(r.id) ?: 0.0
                        val shape = RoundedCornerShape(3.dp)
                        Box(
                            Modifier.weight(1f).height(16.dp)
                                .background(if (n > 0) color.copy(alpha = UsageRules.level(n, max).toFloat()) else p.surfaceStrong, shape)
                                .then(if (d.day == today) Modifier.border(1.dp, p.inkFaint, shape) else Modifier)
                                .clearAndSetSemantics { contentDescription = UsageRules.cellText(d, r) },
                        )
                    }
                }
            }
        }
        // The day numbers, as under Per day (a few when the month is dense).
        Row(Modifier.fillMaxWidth().clearAndSetSemantics {}, horizontalArrangement = Arrangement.spacedBy(gap)) {
            s.perDay.forEachIndexed { i, d ->
                val n = d.day.takeLast(2).toIntOrNull() ?: 0
                Text(if (s.perDay.size <= 14 || n == 1 || n % 7 == 1 || i == s.perDay.size - 1) "$n" else " ", fontSize = 9.sp, color = p.inkFaint, maxLines = 1, softWrap = false,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center, modifier = Modifier.weight(1f).wrapContentWidth(Alignment.CenterHorizontally, unbounded = true))
            }
        }
    }
}
