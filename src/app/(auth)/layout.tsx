export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-12">
      {/* wavexcel.in-style orb glow behind the hero */}
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-[18%] h-[28rem] w-[28rem] -translate-x-1/2 rounded-full opacity-60 blur-3xl dark:opacity-80"
        style={{
          background:
            "radial-gradient(circle at 35% 40%, rgba(160, 90, 255, 0.45), transparent 60%), radial-gradient(circle at 65% 60%, rgba(57, 115, 233, 0.45), transparent 60%)",
        }}
      />
      <div className="relative mb-8 text-center">
        <p className="wx-eyebrow">AI Mock Interviews</p>
        <h1 className="wx-headline mt-4 text-3xl leading-tight sm:text-4xl">
          Interview practice for <span className="wx-soft">every student</span>
        </h1>
      </div>
      <div className="relative w-full max-w-md [&>div]:wx-glass [&>div]:shadow-[0_0_40px_0_hsl(var(--glow)/0.18)]">
        {children}
      </div>
    </div>
  );
}
