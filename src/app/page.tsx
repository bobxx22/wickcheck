import { Checker } from "@/components/Checker";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";

export default function Home() {
  return (
    <>
      <Header />
      <main className="flex-1">
        <Checker />
      </main>
      <Footer />
    </>
  );
}
