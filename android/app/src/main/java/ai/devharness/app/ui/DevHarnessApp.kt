package ai.devharness.app.ui

import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ai.devharness.app.ui.navigation.DevHarnessNavigation
import ai.devharness.app.ui.theme.DevHarnessTheme
import ai.devharness.app.viewmodel.AppViewModel

@androidx.compose.runtime.Composable
fun DevHarnessApp(appViewModel: AppViewModel = viewModel()) {
    val isDarkTheme by appViewModel.isDarkTheme.collectAsStateWithLifecycle()

    DevHarnessTheme(darkTheme = isDarkTheme) {
        DevHarnessNavigation(
            isDarkTheme = isDarkTheme,
            onThemeChange = appViewModel::setDarkTheme,
        )
    }
}
