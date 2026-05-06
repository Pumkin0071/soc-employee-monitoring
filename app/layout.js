import "./globals.css";

export const metadata = {
  title: "Employee Monitor",
  description: "Next.js dashboard for the employee activity tracking system.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
