import { createFileRoute } from "@tanstack/react-router";
import { QhSettings } from "../custom/QhSettings";

export const Route = createFileRoute("/_chat/settings/qh")({ component: QhSettings });
