import { signup } from "../../../../lib/server/auth-routes";

// D-909: the online web's sign-up form (name, email, password).
export const dynamic = "force-dynamic";
export const POST = (req: Request) => signup(req);
