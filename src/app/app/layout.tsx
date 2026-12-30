import { auth } from "@clerk/nextjs/server";
import { Shell } from "@/components/shell";

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  // Sends signed-out visitors to sign in. The data itself is protected in Convex.
  await auth.protect();
  return <Shell>{children}</Shell>;
}
