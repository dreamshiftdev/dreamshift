package dev.taskdesk.mobile.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import dev.taskdesk.mobile.Project
import dev.taskdesk.mobile.ProjectsInfo
import dev.taskdesk.mobile.Segment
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

    // What differs between the save and the restore: plain, so the running screen does not follow it.
    private var wide = false
    private var server = "home"

    /** The Chats list as MainActivity lays it out: the dialogs, then the list where the window's width puts it. */
    private fun chats() = StateRestorationTester(compose).apply {
        setContent {
            DreamshiftTheme {
                key(server) {
                    var form by rememberSaveable { mutableStateOf<String?>(null) }
                    ProjectDialogs(form, null, emptyList(), emptyList(), { form = it }, {}, { _, _, _, _, _ -> }, { _, _, _, _, _ -> }, {})
                    val list: @Composable () -> Unit = {
                        TaskListScreen(emptyList(), true, null, Segment.ACTIVE, {}, onOpen = {}, onNew = {}, projects = ProjectsInfo(sort = "folders"), onNewProject = { form = "" })
                    }
                    WideFrame(on = wide, rail = {}, showList = true, list = list) { if (wide) NoTaskOpen() else list() }
                }
            }
        }
    }

    private fun field(label: String) = compose.onNode(hasSetTextAction() and hasText(label))

    private fun openNewProject() {
        compose.onNodeWithContentDescription("Sort and filter chats").performClick()
        compose.onNodeWithText("New project…").performClick()
    }

    private fun fillNewProject() {
        openNewProject()
        field("Project name").performTextInput("Boat")
        field("Default working folder").performTextInput("/srv/boat")
        field("Project instructions").performTextInput("Check the ropes")
        compose.onNodeWithText("Star").performScrollTo().performClick()
        compose.onNodeWithText("Green").performScrollTo().performClick()
    }

    @Test
    fun `new project from the list keeps what was entered when the phone turns sideways`() {
        val app = chats()
        fillNewProject()
        wide = true
        app.emulateSavedInstanceStateRestore()
        for (text in listOf("Boat", "/srv/boat", "Check the ropes")) field(text).assertExists()
        for (choice in listOf("Star", "Green")) compose.onNodeWithText(choice).assertIsSelected()
    }

    @Test
    fun `project settings keep the edited text`() {
        val app = StateRestorationTester(compose)
        app.setContent {
            DreamshiftTheme {
                ProjectScreen(
                    Project("p1", "Garden", instructions = "Water daily"), load = { emptyList() }, loadFiles = { emptyList() }, onAddFile = { _, _ -> emptyList() }, onRemoveFile = { emptyList() },
                    onEdit = { _, _, _, _ -> }, onRemove = {}, offline = false, person = "", onBack = {}, onOpen = {}, onNew = {},
                )
            }
        }
        compose.onNodeWithContentDescription("Project settings").performClick()
        compose.onNodeWithText("Project settings").performClick()
        field("Water daily").performTextReplacement("Water twice a day")
        app.emulateSavedInstanceStateRestore()
        field("Water twice a day").assertExists()
    }

    @Test
    fun `another server never shows the form`() {
        val app = chats()
        fillNewProject()
        server = "work"
        app.emulateSavedInstanceStateRestore()
        compose.onNodeWithText("Project name").assertDoesNotExist()
        openNewProject()
        field("Boat").assertDoesNotExist()
    }
}
