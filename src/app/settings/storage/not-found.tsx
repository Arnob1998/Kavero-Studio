import { AuthShell } from "../../auth/auth-shell";
import { StorageResultView } from "./storage-result-view";
export default function StorageNotFound() { return <AuthShell><StorageResultView reason="not-found" /></AuthShell>; }
