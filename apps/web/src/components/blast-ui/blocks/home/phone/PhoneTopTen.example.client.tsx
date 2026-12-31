"use client";

import { PhoneTopTen, type TopTenLeader } from "./PhoneTopTen.tsx";

export const TopTenToOpen = ({ leaders }: Readonly<{ leaders: readonly TopTenLeader[] }>) => <PhoneTopTen leaders={leaders} onOpen={() => {}} />;
