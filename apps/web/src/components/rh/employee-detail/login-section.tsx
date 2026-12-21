import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { formatTaxId } from "@rlpapp/shared/formatters";
import { normalizeUsername, sanitizeUsernameInput, suggestUsername } from "@rlpapp/shared/usernames";
import { Link } from "@tanstack/react-router";
import { useAction, useMutation, useQuery } from "convex/react";
import { KeyRound, Link2, Unlink } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  Field,
  MIN_PASSWORD_LENGTH,
  PasswordInput,
} from "@/components/configuracoes/usuarios/user-form-fields";
import { PersonScheduleSelect } from "@/components/rh/time-clock/person-schedule-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCan } from "@/hooks/use-can";
import { getErrorMessage } from "@/lib/errors";

import type { EmployeeSummary } from "./employee-form";

export type LoginForm = { username: string; password: string; clocksIn: boolean };

/** Login sugerido pelo nome ("Maria da Silva Souza" → "maria.souza"). */
export function suggestedLogin(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  return suggestUsername(parts[0]!, parts.length > 1 ? parts[parts.length - 1]! : "");
}

export function emptyLoginForm(name: string, hasCpf: boolean): LoginForm {
  return { username: suggestedLogin(name), password: "", clocksIn: hasCpf };
}

export function loginFormValid(form: LoginForm): boolean {
  return normalizeUsername(form.username).length >= 4 && form.password.length >= MIN_PASSWORD_LENGTH;
}

/** Usuário, senha e se já bate ponto: o login nasce sem acessos, só com o ponto. */
export function LoginFields({
  idPrefix,
  form,
  setForm,
  hasCpf,
}: {
  idPrefix: string;
  form: LoginForm;
  setForm: (form: LoginForm) => void;
  hasCpf: boolean;
}) {
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${idPrefix}-username`} label="Login" hint="Sem e-mail: a pessoa entra com login e senha.">
          <Input
            id={`${idPrefix}-username`}
            autoComplete="off"
            value={form.username}
            onChange={(event) =>
              setForm({ ...form, username: sanitizeUsernameInput(event.target.value) })
            }
          />
        </Field>
        <Field id={`${idPrefix}-password`} label="Senha" hint={`Mínimo de ${MIN_PASSWORD_LENGTH} caracteres.`}>
          <PasswordInput
            id={`${idPrefix}-password`}
            value={form.password}
            onChange={(password) => setForm({ ...form, password })}
          />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={form.clocksIn && hasCpf}
          disabled={!hasCpf}
          onCheckedChange={(checked) => setForm({ ...form, clocksIn: checked === true })}
        />
        Bate ponto pelo app
        {!hasCpf && <span className="text-xs text-muted-foreground">(informe o CPF na ficha)</span>}
      </label>
    </div>
  );
}

/** Login da ficha: quem é, se bate ponto e o horário; ou criar e ligar um. */
export function LoginSection({ employee }: { employee: EmployeeSummary }) {
  const info = useQuery(api.employees.loginInfo, { employeeId: employee._id });
  const canManage = useCan("rh.funcionarios.login");
  const canWritePonto = useCan("rh.ponto.write");
  const linkUser = useMutation(api.employees.linkUser);
  const [busy, setBusy] = useState(false);

  async function unlink() {
    setBusy(true);
    try {
      await linkUser({ employeeId: employee._id, userId: null });
      toast.success("Login desligado da ficha");
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao desligar o login"));
    } finally {
      setBusy(false);
    }
  }

  const user = info?.user ?? null;
  return (
    <section className="grid gap-2 rounded-lg border p-3">
      <p className="text-[11px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
        Login e ponto
      </p>
      {info === undefined ? (
        <p className="text-muted-foreground">Carregando...</p>
      ) : info && user ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{user.login ?? user.name}</span>
            {!user.isActive && <Badge variant="secondary">Inativo</Badge>}
            <Badge variant={user.clocksIn ? "default" : "outline"}>
              {user.clocksIn ? "Bate ponto" : "Não bate ponto"}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">Horário:</span>
            <PersonScheduleSelect
              person={{
                userId: user._id,
                name: user.name,
                workScheduleId: info.workScheduleId,
                workScheduleName: info.workScheduleName,
                legacySchedule: info.legacySchedule,
              }}
              canWrite={canWritePonto}
            />
          </div>
          {employee.cpf && info.pontoCpf !== employee.cpf.replace(/\D/g, "") ? (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              O ponto ainda não tem o CPF desta ficha ({formatTaxId(employee.cpf)}). Salve a ficha de novo.
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            CPF, admissão e cargo vão desta ficha para o ponto. Liberar ou retirar o ponto fica em{" "}
            <Link to="/rh/ponto/configuracoes" className="underline underline-offset-2">
              Ponto → Configurações
            </Link>
            .
          </p>
          {canManage && (
            <div>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void unlink()}>
                <Unlink />
                Desligar login
              </Button>
            </div>
          )}
        </div>
      ) : (
        <NoLogin employee={employee} canManage={canManage} />
      )}
    </section>
  );
}

type Mode = "idle" | "create" | "link";

function NoLogin({ employee, canManage }: { employee: EmployeeSummary; canManage: boolean }) {
  const [mode, setMode] = useState<Mode>("idle");
  const hasCpf = Boolean(employee.cpf);
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">
        Sem login. Todo funcionário precisa de um para bater ponto e usar o app.
      </p>
      {canManage && mode === "idle" && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setMode("create")}>
            <KeyRound />
            Criar login
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode("link")}>
            <Link2 />
            Ligar a um usuário que já existe
          </Button>
        </div>
      )}
      {mode === "create" && (
        <CreateLogin employee={employee} hasCpf={hasCpf} onDone={() => setMode("idle")} />
      )}
      {mode === "link" && <LinkExistingUser employee={employee} onDone={() => setMode("idle")} />}
    </div>
  );
}

function CreateLogin({
  employee,
  hasCpf,
  onDone,
}: {
  employee: EmployeeSummary;
  hasCpf: boolean;
  onDone: () => void;
}) {
  const createLogin = useAction(api.employees.createLogin);
  const [form, setForm] = useState(() => emptyLoginForm(employee.name, hasCpf));
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await createLogin({
        employeeId: employee._id,
        username: normalizeUsername(form.username),
        password: form.password,
        clocksIn: form.clocksIn && hasCpf,
      });
      toast.success(`Login de ${employee.name} criado`);
      onDone();
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao criar o login"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-3">
      <LoginFields idPrefix="employee-login" form={form} setForm={setForm} hasCpf={hasCpf} />
      <div className="flex gap-2">
        <Button size="sm" disabled={!loginFormValid(form) || saving} onClick={() => void save()}>
          Criar login
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

function LinkExistingUser({ employee, onDone }: { employee: EmployeeSummary; onDone: () => void }) {
  const users = useQuery(api.employees.linkableUsers, { employeeId: employee._id });
  const linkUser = useMutation(api.employees.linkUser);
  const [userId, setUserId] = useState<Id<"users"> | "">("");
  const [saving, setSaving] = useState(false);
  const selected = userId || users?.find((user) => user.suggested)?._id || "";

  async function save() {
    if (!selected) return;
    setSaving(true);
    try {
      await linkUser({ employeeId: employee._id, userId: selected });
      toast.success("Login ligado à ficha");
      onDone();
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao ligar o login"));
    } finally {
      setSaving(false);
    }
  }

  if (users === undefined) return <p className="text-muted-foreground">Carregando...</p>;
  if (users.length === 0) {
    return <p className="text-sm text-muted-foreground">Nenhum usuário sem ficha disponível.</p>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={selected} onValueChange={(value) => setUserId(value as Id<"users">)}>
        <SelectTrigger aria-label="Usuário" className="h-8 w-64">
          <SelectValue placeholder="Escolha o usuário" />
        </SelectTrigger>
        <SelectContent>
          {users.map((user) => (
            <SelectItem key={user._id} value={user._id}>
              {user.name}
              {user.login && user.login !== user.name ? ` (${user.login})` : ""}
              {user.suggested ? " · mesmo nome" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button size="sm" disabled={!selected || saving} onClick={() => void save()}>
        Ligar
      </Button>
      <Button size="sm" variant="ghost" onClick={onDone}>
        Cancelar
      </Button>
    </div>
  );
}
