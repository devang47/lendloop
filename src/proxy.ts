import { clerkMiddleware } from "@clerk/nextjs/server";

// Makes the session available to server components. Access itself is checked in
// src/app/app/layout.tsx and, for every read and write, in the Convex functions.
export default clerkMiddleware();

export const config = {
  matcher: ["/((?!_next|.*\\.(?:ico|png|svg|jpg|css|js|woff2?)$).*)"],
};
