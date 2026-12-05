import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Neraca — Finance Workspace',
  description: 'MVP ERP Finance oleh Programmerdistro',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="id"><body>{children}</body></html>;
}
