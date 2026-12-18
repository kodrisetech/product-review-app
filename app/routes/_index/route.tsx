import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";

export async function loader({ request }: LoaderFunctionArgs) {
  const search = new URL(request.url).searchParams.toString();
  throw redirect(`/app${search ? `?${search}` : ""}`);
}

export default function RootRoute() {
  return null;
}
