package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import dev.taskdesk.mobile.Project
import dev.taskdesk.mobile.ProjectsInfo
import dev.taskdesk.mobile.Segment
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The project form keeps its text when Android starts the activity again: a turned phone, dark mode (#7777). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ProjectFormRestoreTest {
    @get:Rule
    val compose = createComposeRule()

    private val garden = Project("p1", "Garden", cwd = "/srv/garden", instructions = "Water daily")
    private val kitchen = Project("p2", "Kitchen", cwd = "/srv/kitchen", instructions = "Clean daily")

    // What may differ between the save and the restore: plain, so the running screen does not follow it.
    private var wide = false
    private var known = listOf(garden, kitchen)
    private var server = "home"

    /** The page over the list (narrow) or beside it (wide): null = none, "new" = New chat, "chat", or a project's id. */
    private var page by mutableStateOf<String?>(null)
    private val created = mutableListOf<List<String?>>()

    /** MainActivity's layout: one server's screens, the list's dialogs, then the list where the window's width puts it. */
    @Composable
    private fun App() = key(server) {
        var form by rememberSaveable { mutableStateOf<String?>(null) }
        var removing by rememberSaveable { mutableStateOf<String?>(null) }
        ProjectDialogs(
            form, removing, known, emptyList(), { form = it }, { removing = it },
            onCreate = { name, cwd, instructions, icon, color -> created += listOf(name, cwd, instructions, icon, color) },
            onEdit = { _, _, _, _, _ -> }, onRemove = {},
        )
        val chats: @Composable () -> Unit = {
            TaskListScreen(
                emptyList(), true, null, Segment.ACTIVE, {}, onOpen = {}, onNew = {},
                projects = ProjectsInfo(sort = "folders", projects = known),
                onNewProject = { form = "" }, onEditProject = { form = it }, onRemoveProject = { removing = it },
            )
        }
        WideFrame(on = wide, rail = {}, showList = true, list = chats) {
            val project = known.firstOrNull { it.id == page }
            when {
                page == "new" -> NewTaskScreen(
                    emptyList(), emptyList(), emptyList(), emptyList(), emptyList(), {}, sending = false, error = null, offline = false, voiceOn = false, shared = null,
                    onBack = {}, onDictate = { _, _ -> }, onStart = {}, onCreateProject = { _, _, _, _, _ -> "p3" },
                )
                page == "chat" -> Text("The open chat")
                project != null -> ProjectScreen(
                    project, load = { emptyList() }, loadFiles = { emptyList() }, onAddFile = { _, _ -> emptyList() }, onRemoveFile = { emptyList() },
                    onEdit = { _, _, _, _ -> }, onRemove = {}, offline = false, person = "", onBack = {}, onOpen = {}, onNew = {},
                )
                else -> Scaffold { pad -> Box(Modifier.padding(pad)) { if (wide) NoTaskOpen() else chats() } }
            }
        }
    }

    private fun app() = StateRestorationTester(compose).apply { setContent { DreamshiftTheme { App() } } }

    /** The activity starts again, in a wide (phone turned sideways) or narrow window. */
    private fun StateRestorationTester.turn(toWide: Boolean) {
        wide = toWide
        emulateSavedInstanceStateRestore()
    }

    private fun field(label: String) = compose.onNode(hasSetTextAction() and hasText(label))

    private fun openNewProject() {
        compose.onNodeWithContentDescription("Sort and filter chats").performClick()
        compose.onNodeWithText("New project…").performClick()
    }

    private fun openNewProjectInNewChat() {
        compose.onNodeWithText("No project").performScrollTo().performClick()
        compose.onNodeWithText("New project…").performClick()
    }

    private fun openSettingsInList(row: Int) {
        compose.onAllNodesWithContentDescription("More")[row].performClick()
        compose.onNodeWithText("Project settings").performClick()
    }

    private fun openSettingsOnPage() {
        compose.onNodeWithContentDescription("Project settings").performClick()
        compose.onNodeWithText("Project settings").performClick()
    }

    private fun fillNewProject() {
        openNewProject()
        field("Project name").performTextInput("Boat")
        field("Default working folder").performTextInput("/srv/boat")
        field("Project instructions").performTextInput("Check the ropes")
        compose.onNodeWithText("Star").performScrollTo().performClick()
        compose.onNodeWithText("Green").performScrollTo().performClick()
    }

    private fun assertNewProjectFilled() {
        field("Boat").assertExists()
        field("/srv/boat").assertExists()
        field("Check the ropes").assertExists()
        compose.onNodeWithText("Star").assertIsSelected()
        compose.onNodeWithText("Green").assertIsSelected()
    }

    @Test
    fun `new project from the list keeps everything through both turns and saves it`() {
        val app = app()
        fillNewProject()
        app.turn(toWide = false) // dark mode: the same window
        assertNewProjectFilled()
        app.turn(toWide = true)
        assertNewProjectFilled()
        app.turn(toWide = false)
        assertNewProjectFilled()
        compose.onNodeWithText("Save").performClick()
        compose.waitForIdle()
        assertEquals(listOf(listOf("Boat", "/srv/boat", "Check the ropes", "star", "green")), created)
        compose.onNodeWithText("Project name").assertDoesNotExist()
    }

    @Test
    fun `project settings from the list keep the edited text`() {
        val app = app()
        openSettingsInList(0)
        field("Water daily").performTextReplacement("Water twice a day")
        app.turn(toWide = true)
        compose.onNodeWithText("Edit project Garden").assertIsDisplayed()
        field("Water twice a day").assertExists()
    }

    @Test
    fun `project settings on the project's page keep the edited text`() {
        page = "p1"
        val app = app()
        openSettingsOnPage()
        field("Water daily").performTextReplacement("Water twice a day")
        app.turn(toWide = true)
        field("Water twice a day").assertExists()
        app.turn(toWide = false)
        field("Water twice a day").assertExists()
    }

    @Test
    fun `new project from New chat keeps what was typed`() {
        page = "new"
        val app = app()
        openNewProjectInNewChat()
        field("Project name").performTextInput("Boat")
        field("Project instructions").performTextInput("Check the ropes")
        app.turn(toWide = true)
        field("Boat").assertExists()
        field("Check the ropes").assertExists()
    }

    @Test
    fun `the list's form stays open when a turn puts a chat over the list`() {
        page = "chat"
        wide = true
        val app = app()
        fillNewProject()
        app.turn(toWide = false)
        compose.onNodeWithText("The open chat").assertExists()
        assertNewProjectFilled()
    }

    @Test
    fun `the list's form never fills New chat's form`() {
        page = "new"
        wide = true
        val app = app()
        fillNewProject()
        app.turn(toWide = false)
        compose.onNodeWithText("Cancel").performClick()
        openNewProjectInNewChat()
        field("Boat").assertDoesNotExist()
        compose.onNodeWithText("Cancel").performClick()
        compose.runOnIdle { page = null }
        compose.onNodeWithText("Project name").assertDoesNotExist()
    }

    @Test
    fun `a dismissed form starts empty the next time`() {
        val app = app()
        fillNewProject()
        app.turn(toWide = true)
        compose.onNodeWithText("Cancel").performClick()
        app.turn(toWide = false)
        compose.onNodeWithText("Project name").assertDoesNotExist()
        openNewProject()
        field("Boat").assertDoesNotExist()
        field("Check the ropes").assertDoesNotExist()
    }

    @Test
    fun `another server never shows the form`() {
        val app = app()
        fillNewProject()
        server = "work"
        app.turn(toWide = false)
        compose.onNodeWithText("Project name").assertDoesNotExist()
        openNewProject()
        field("Boat").assertDoesNotExist()
    }

    @Test
    fun `a removed project's text never shows in another project's settings from the list`() {
        val app = app()
        openSettingsInList(0)
        field("Water daily").performTextReplacement("Water twice a day")
        known = listOf(kitchen) // removed on the computer while the app was away
        app.turn(toWide = false)
        compose.onNodeWithText("Edit project Garden").assertDoesNotExist()
        openSettingsInList(0)
        field("Clean daily").assertExists()
        field("Water twice a day").assertDoesNotExist()
    }

    @Test
    fun `a removed project's settings never open on another project's page`() {
        page = "p1"
        val app = app()
        openSettingsOnPage()
        field("Water daily").performTextReplacement("Water twice a day")
        known = listOf(kitchen)
        app.turn(toWide = false)
        compose.runOnIdle { page = "p2" }
        compose.onNodeWithText("Edit project Kitchen").assertDoesNotExist()
        openSettingsOnPage()
        field("Clean daily").assertExists()
        field("Water twice a day").assertDoesNotExist()
    }

    @Test
    fun `remove project in the list's form asks first`() {
        app()
        openSettingsInList(0)
        compose.onNodeWithText("Remove project").performScrollTo().performClick()
        compose.onNodeWithText("Remove project Garden").assertIsDisplayed()
        compose.onNodeWithText("Edit project Garden").assertDoesNotExist()
    }
}
