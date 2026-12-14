import type { ReactNode, Ref } from 'react';

interface SectionProps {
  heading: string;
  icon?: ReactNode;
  children: ReactNode;
  sectionRef?: Ref<HTMLElement>;
}

export default function Section({ heading, icon, children, sectionRef }: SectionProps) {
  return (
    /* A row whose component has nothing to show draws no box, so a section whose rows are all
       like that, such as accounts that are not available, draws no heading over an empty gap. */
    <section ref={sectionRef} className="mb-6 hidden has-[[data-settings-row]:not(:empty)]:block">
      <h3 className="text-text-secondary mb-1 flex items-center gap-1.5 text-xs font-medium tracking-wide uppercase">
        {icon}
        {heading}
      </h3>
      {/* A section is a flat group: the label above and the spacing carry the grouping,
          with no box or divider around its rows. */}
      <div className="text-text-primary text-sm">{children}</div>
    </section>
  );
}
