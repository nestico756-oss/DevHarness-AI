package ai.devharness.app.ui.navigation

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DevHarnessNavigationTest {
    @Test
    fun homeProjectsHomeKeepsTheCorrectBottomDestinationSelected() {
        var currentRoute: String? = AppDestination.HOME.route

        assertTrue(isBottomNavigationSelected(currentRoute, AppDestination.HOME))
        currentRoute = AppDestination.PROJECTS.route
        assertTrue(isBottomNavigationSelected(currentRoute, AppDestination.PROJECTS))
        assertFalse(isMoreNavigationSelected(currentRoute))
        currentRoute = AppDestination.HOME.route
        assertTrue(isBottomNavigationSelected(currentRoute, AppDestination.HOME))
    }

    @Test
    fun homeEditorHomeAndRepeatedSwitchesRemainSelectable() {
        var currentRoute: String? = AppDestination.HOME.route
        val sequence = listOf(
            AppDestination.EDITOR,
            AppDestination.HOME,
            AppDestination.EDITOR,
            AppDestination.PROJECTS,
            AppDestination.EDITOR,
            AppDestination.HOME,
        )

        sequence.forEach { destination ->
            assertTrue(shouldNavigate(currentRoute, destination.route))
            currentRoute = destination.route
            assertTrue(isBottomNavigationSelected(currentRoute, destination))
        }
    }

    @Test
    fun moreRemainsSelectedForItsSectionsAndRepeatedSameRouteDoesNotNavigate() {
        assertTrue(isMoreNavigationSelected(MORE_ROUTE))
        assertTrue(isMoreNavigationSelected(AppDestination.GITHUB.route))
        assertTrue(isMoreNavigationSelected(AppDestination.SETTINGS.route))
        assertFalse(isMoreNavigationSelected(AppDestination.EDITOR.route))
        assertFalse(shouldNavigate(AppDestination.HOME.route, AppDestination.HOME.route))
    }
}
