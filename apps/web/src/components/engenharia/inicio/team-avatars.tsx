import type { CrewInService } from "@/hooks/use-crew-in-service";
import type { TeamMember } from "@/lib/engenharia/engineering-home";
import { initials } from "@/lib/rh/time-clock";
import { cn } from "@/lib/utils";

const MAX_SHOWN = 4;

/** A equipe da obra em iniciais; para quem vê quem está em serviço, quem está nela agora ganha o contorno verde. */
export function TeamAvatars({
  team,
  obraId,
  crew,
}: {
  team: readonly TeamMember[];
  obraId: string;
  crew: CrewInService;
}) {
  if (team.length === 0) {
    return <span className="text-xs font-medium text-amber-700">Sem equipe</span>;
  }
  const rest = team.length - MAX_SHOWN;
  return (
    <span className="flex items-center" title={team.map((member) => member.name).join(", ")}>
      <span className="sr-only">{team.map((member) => member.name).join(", ")}</span>
      <span className="flex -space-x-1.5" aria-hidden>
        {team.slice(0, MAX_SHOWN).map((member) => (
          <span
            key={member._id}
            className={cn(
              "flex size-7 items-center justify-center rounded-full border-2 border-white bg-slate-200 text-[10px] font-semibold text-slate-700",
              crew?.get(member._id)?.projectId === obraId && "bg-emerald-100 text-emerald-800 ring-2 ring-emerald-500"
            )}
          >
            {initials(member.name)}
          </span>
        ))}
      </span>
      {rest > 0 ? <span className="ml-1.5 text-xs text-slate-500">+{rest}</span> : null}
    </span>
  );
}
