import { UserRound } from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { initials } from "@/lib/atendimentos/chat-time";
import { cn } from "@/lib/utils";

// Tons de azul para o contato sem foto, fixos por contato.
const TONES = [
  "bg-[#dbe7fb] text-[#1d4ed8]",
  "bg-[#d6eef8] text-[#0b6e99]",
  "bg-[#e3e1fa] text-[#4338ca]",
  "bg-[#dfe6ef] text-[#334e6f]",
];

export function ContactAvatar({
  name,
  thumbnail,
  seed,
  className,
}: {
  name: string | null;
  thumbnail: string | null;
  seed: number | null;
  className?: string;
}) {
  const letters = initials(name);
  return (
    <Avatar className={cn("size-12 text-base after:hidden", className)}>
      {thumbnail ? <AvatarImage src={thumbnail} alt="" /> : null}
      <AvatarFallback
        className={cn("text-[1em] font-semibold", TONES[Math.abs(seed ?? 0) % TONES.length])}
      >
        {letters || <UserRound className="size-[55%]" />}
      </AvatarFallback>
    </Avatar>
  );
}
