import { BackBar } from "@/components/BackBar";
import { guaranteeParts } from "@/lib/guarantee/text";
import { es } from "@/lib/i18n/es";

export const metadata = { title: es.guarantee.metaTitle };

/** Public guarantee page. Text adopted as written (lib/guarantee/text.ts). */
export default function GuaranteePage() {
  return (
    <section className="stack">
      <BackBar href="/" />
      <h1>{es.guarantee.title}</h1>
      {guaranteeParts().map((text, i) => (
        <p key={i}>{text}</p>
      ))}
    </section>
  );
}
