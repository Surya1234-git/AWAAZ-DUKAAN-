"use client";
export default function PrintButton({ label }: { label: string }) {
  return (
    <button className="min-h-12 rounded-full bg-clay px-6 font-bold text-white" onClick={() => window.print()}>
      🖨 {label}
    </button>
  );
}
