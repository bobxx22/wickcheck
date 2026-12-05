import type { Metadata } from "next";
import { Suspense } from "react";

import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { WalletView } from "@/components/WalletView";

export const metadata: Metadata = {
  title: "Wickcheck: a wallet's Phoenix record",
  description: "Paste a Solana wallet and see its Phoenix perpetuals trades, newest first, after fees.",
};

export default function WalletPage() {
  return (
    <>
      <Header />
      <main className="flex-1">
        {/* The address can come in the link, which is read in the browser. */}
        <Suspense>
          <WalletView />
        </Suspense>
      </main>
      <Footer />
    </>
  );
}
