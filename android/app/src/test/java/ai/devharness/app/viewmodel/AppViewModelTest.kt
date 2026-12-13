package ai.devharness.app.viewmodel

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppViewModelTest {
    @Test
    fun darkThemeIsEnabledByDefault() {
        val viewModel = AppViewModel()

        assertTrue(viewModel.isDarkTheme.value)
    }

    @Test
    fun themeCanBeChangedToLightAndBack() {
        val viewModel = AppViewModel()

        viewModel.setDarkTheme(false)
        assertFalse(viewModel.isDarkTheme.value)

        viewModel.setDarkTheme(true)
        assertTrue(viewModel.isDarkTheme.value)
    }
}
