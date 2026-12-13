package ai.devharness.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val ProfessionalDarkColors = darkColorScheme(
    primary = Color(0xFF8AB4F8),
    onPrimary = Color(0xFF10213A),
    secondary = Color(0xFFB4C7E7),
    background = Color(0xFF111315),
    surface = Color(0xFF1B1E22),
    surfaceVariant = Color(0xFF292D32),
    onSurface = Color(0xFFE2E5E9),
    onSurfaceVariant = Color(0xFFB8C0CA),
)

private val ProfessionalLightColors = lightColorScheme(
    primary = Color(0xFF245DA8),
    onPrimary = Color.White,
    secondary = Color(0xFF445D7A),
    background = Color(0xFFF5F6F8),
    surface = Color(0xFFFFFFFF),
    surfaceVariant = Color(0xFFE8EBEF),
    onSurface = Color(0xFF191C20),
    onSurfaceVariant = Color(0xFF454B53),
)

@Composable
fun DevHarnessTheme(
    darkTheme: Boolean,
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) ProfessionalDarkColors else ProfessionalLightColors,
        content = content,
    )
}
