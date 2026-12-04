import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import ActionsView from "@/components/ActionsView";
import { SESSION_COOKIE } from "@/lib/session";
export const metadata: Metadata = { title: "Action Center | Ambition Gazette", description: "Commitments connected to your ambitions and reality." };
export default async function Page() { const jar = await cookies(); if (!jar.get(SESSION_COOKIE)?.value) redirect("/login"); return <ActionsView />; }
