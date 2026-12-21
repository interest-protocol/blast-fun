"use client";

import { createContext } from "react";

export const ProfileActivity = createContext<Readonly<{ callsign: string; own: boolean }> | null>(null);

