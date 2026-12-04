"use client";

import React from "react";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";

/**
 * GraphSidebar: Standardized with the rest of Ambition Gazette.
 * Renders the uniform DashboardSidebar pinned to the "graph" active tab.
 */
export function GraphSidebar() {
  return <DashboardSidebar activeNav="graph" />;
}

export default GraphSidebar;
