import { redirect } from "next/navigation";

export default function Home() {
  // The access token lives in localStorage, so auth state is known only on
  // the client. /chat redirects to /login when no valid session exists.
  redirect("/chat");
}
