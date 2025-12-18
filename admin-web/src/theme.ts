import { createTheme } from '@mui/material/styles';
import { alpha } from '@mui/material';

export const theme = createTheme({
  palette: {
    mode: 'dark',
    primary: { main: '#10b981' },      // emerald
    secondary: { main: '#60a5fa' },    // blue
    background: { default: '#0b0d10', paper: '#111827' },
    text: { primary: '#e5e7eb', secondary: '#9ca3af' },
    divider: '#1f2937'
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily: 'Inter, system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, Noto Sans, Helvetica Neue, Arial, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol"',
    h6: { fontWeight: 600 }
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: {
          backgroundColor: '#0b0d10',
          color: '#e5e7eb'
        }
      }
    },
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: 'none'
        }
      }
    },
    MuiAppBar: {
      styleOverrides: {
        root: { backgroundColor: '#0f172a' }
      }
    },
    MuiButton: {
      styleOverrides: {
        root: { textTransform: 'none', fontWeight: 600 }
      }
    },
    MuiChip: {
      styleOverrides: {
        root: { color: '#e5e7eb' }
      }
    },
    MuiTabs: {
      styleOverrides: {
        indicator: { backgroundColor: '#10b981' }
      }
    }
  }
});