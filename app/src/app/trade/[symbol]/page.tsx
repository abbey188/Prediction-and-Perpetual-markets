import { Suspense } from "react";
import TradeClient from "./TradeClient";

export default function Page() {
  return <Suspense fallback={<div className="max-w-[1240px] mx-auto"><div className="skel h-[520px]" /></div>}><TradeClient /></Suspense>;
}
