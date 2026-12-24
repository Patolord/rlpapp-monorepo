import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  STAFF_GROUPS,
  STAFF_GROUP_LABELS,
  type StaffGroup,
} from "@rlpapp/shared/rh/staffGroups";
import { createFileRoute } from "@tanstack/react-router";
import { Plus, Search } from "lucide-react";
import { useState } from "react";
import {
  EMPLOYMENT_TYPES,
  EMPLOYMENT_TYPE_LABELS,
  type EmploymentType,
  employmentTypeOf,
} from "@rlpapp/shared/rh/employeeDocuments";

import { AuthShell } from "@/components/auth-shell";
import { usePackedQuery } from "@/hooks/use-packed-query";
import {
  EmployeeCreateDialog,
  EmployeeDetailDialog,
  STATUS_LABEL,
} from "@/components/rh/employee-detail-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCentsInput } from "@/lib/rh/money";
import { cn } from "@/lib/utils";

type GroupFilter = StaffGroup | "all";

export const Route = createFileRoute("/rh/funcionarios/")({
  component: FuncionariosPage,
});

function FuncionariosPage() {
  return (
    <AuthShell>
      <FuncionariosContent />
    </AuthShell>
  );
}

function FuncionariosContent() {
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [groupFilter, setGroupFilter] = useState<GroupFilter>("all");
  const [typeFilter, setTypeFilter] = useState<EmploymentType | "all">("all");
  const allEmployees = usePackedQuery(api.employees.list, {
    includeArchived,
    search: search.trim() || undefined,
  });
  const countByType = new Map<EmploymentType, number>();
  for (const employee of allEmployees ?? []) {
    const type = employmentTypeOf(employee.employmentType);
    countByType.set(type, (countByType.get(type) ?? 0) + 1);
  }
  const byType =
    typeFilter === "all"
      ? allEmployees
      : allEmployees?.filter(
          (employee) => employmentTypeOf(employee.employmentType) === typeFilter
        );
  const countByGroup = new Map<StaffGroup, number>();
  for (const employee of byType ?? []) {
    countByGroup.set(
      employee.staffGroup,
      (countByGroup.get(employee.staffGroup) ?? 0) + 1
    );
  }
  const employees =
    groupFilter === "all"
      ? byType
      : byType?.filter((employee) => employee.staffGroup === groupFilter);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Funcionários</h1>
          <p className="text-sm text-muted-foreground">
            Pessoal de obra, manutenção e escritório, com os padrões usados na
            folha mensal.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus />
          Novo funcionário
        </Button>
      </div>

      <EmployeeCreateDialog open={createOpen} onOpenChange={setCreateOpen} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Lista</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative max-w-sm flex-1">
              <Search className="absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
              <Input
                className="pl-8"
                placeholder="Buscar nome, cargo, código ou CPF…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(event) => setIncludeArchived(event.target.checked)}
                className="size-4 accent-primary"
              />
              Mostrar arquivados
            </label>
          </div>
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label="Filtrar por vínculo"
          >
            {(["all", ...EMPLOYMENT_TYPES] as const).map((type) => {
              const count =
                type === "all"
                  ? (allEmployees?.length ?? 0)
                  : (countByType.get(type) ?? 0);
              if (type !== "all" && type !== "clt" && count === 0) return null;
              const selected = typeFilter === type;
              return (
                <Button
                  key={type}
                  size="sm"
                  variant={selected ? "secondary" : "outline"}
                  aria-pressed={selected}
                  onClick={() => setTypeFilter(type)}
                  className={cn(selected && "border-transparent")}
                >
                  {type === "all" ? "Todos os vínculos" : EMPLOYMENT_TYPE_LABELS[type]}
                  <span className="text-muted-foreground tabular-nums">
                    {count}
                  </span>
                </Button>
              );
            })}
          </div>
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label="Filtrar por equipe"
          >
            {(["all", ...STAFF_GROUPS] as const).map((group) => {
              const count =
                group === "all"
                  ? (byType?.length ?? 0)
                  : (countByGroup.get(group) ?? 0);
              const selected = groupFilter === group;
              return (
                <Button
                  key={group}
                  size="sm"
                  variant={selected ? "secondary" : "outline"}
                  aria-pressed={selected}
                  onClick={() => setGroupFilter(group)}
                  className={cn(selected && "border-transparent")}
                >
                  {group === "all" ? "Todos" : STAFF_GROUP_LABELS[group]}
                  <span className="text-muted-foreground tabular-nums">
                    {count}
                  </span>
                </Button>
              );
            })}
          </div>
          {employees === undefined ? (
            <p className="text-muted-foreground">Carregando...</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cód.</TableHead>
                  <TableHead>Nome</TableHead>
                  <TableHead>Equipe</TableHead>
                  <TableHead>Cargo</TableHead>
                  <TableHead className="text-right">Sal. base</TableHead>
                  <TableHead>Pagamento</TableHead>
                  <TableHead>Situação</TableHead>
                  <TableHead>Login</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {employees.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={9}
                      className="py-8 text-center text-muted-foreground"
                    >
                      {search.trim()
                        ? "Nenhum funcionário corresponde à busca."
                        : groupFilter !== "all"
                          ? `Nenhum funcionário de ${STAFF_GROUP_LABELS[groupFilter].toLowerCase()} cadastrado.`
                          : "Nenhum funcionário cadastrado."}
                    </TableCell>
                  </TableRow>
                ) : (
                  employees.map((employee) => (
                  <TableRow key={employee._id}>
                    <TableCell className="text-muted-foreground">
                      {employee.code ?? "—"}
                    </TableCell>
                    <TableCell className="font-medium">
                      {employee.name}
                      {employmentTypeOf(employee.employmentType) !== "clt" ? (
                        <Badge variant="outline" className="ml-2 font-normal">
                          {EMPLOYMENT_TYPE_LABELS[employmentTypeOf(employee.employmentType)]}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {STAFF_GROUP_LABELS[employee.staffGroup]}
                    </TableCell>
                    <TableCell>{employee.jobTitle ?? "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCentsInput(employee.baseSalaryCents)}
                    </TableCell>
                    <TableCell>{employee.paymentMethod.toUpperCase()}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          employee.status === "active" ? "default" : "outline"
                        }
                      >
                        {STATUS_LABEL[employee.status]}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {employee.login ? (
                        <span className="text-muted-foreground">{employee.login}</span>
                      ) : employee.archivedAt ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <Badge variant="outline" className="text-amber-700 dark:text-amber-400">
                          Sem login
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <EmployeeDetailDialog employee={employee} />
                    </TableCell>
                  </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
