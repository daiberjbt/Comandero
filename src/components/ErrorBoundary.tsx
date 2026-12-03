import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

function sanitizeDisplayError(raw: string): string {
  if (!raw) return 'Error inesperado en la aplicación.';
  // Avoid displaying serialized internal JSON error payloads or emails/tokens in UI
  if (raw.trim().startsWith('{')) {
    return 'Ocurrió un problema de permisos o sincronización al procesar la operación.';
  }
  return raw
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[correo oculto]')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, '[token oculto]')
    .slice(0, 220);
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: sanitizeDisplayError(error?.message || ''),
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FAF7F2] dark:bg-[#161412] p-6">
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-[#201D1A] border border-[#E7E0D5] dark:border-[#35302A] p-6 shadow-sm space-y-4">
            <h2 className="text-lg font-semibold text-[#1E1B18] dark:text-[#F4EFE6]">
              Ocurrió un inconveniente
            </h2>
            <p className="text-sm text-[#6E675F] dark:text-[#A8A095] break-words">
              {this.state.message}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="w-full py-2.5 px-4 rounded-xl bg-[#F5B82E] hover:bg-[#E5A820] text-[#1E1B18] font-medium text-sm transition-colors"
            >
              Recargar Comandero
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
