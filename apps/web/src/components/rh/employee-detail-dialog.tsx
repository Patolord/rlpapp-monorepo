import { useState } from "react";
import { api } from "@rlpapp/backend/convex/_generated/api";
import { formatTaxId } from "@rlpapp/shared/formatters";
import { EMPLOYMENT_TYPE_LABELS, entersPayroll, formatPis } from "@rlpapp/shared/rh/employeeDocuments";
import { STAFF_GROUP_LABELS } from "@rlpapp/shared/rh/staffGroups";
import { normalizeUsername } from "@rlpapp/shared/usernames";
import { useAction, useMutation } from "convex/react";
import { Archive, Pencil, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { AlimonySection } from "@/components/rh/employee-detail/alimony-section";
import { EmployeeFields } from "@/components/rh/employee-detail/employee-fields";
import {
  PAYMENT_METHOD_LABEL,
  STATUS_LABEL,
  describeBenefits,
  describeCtps,
  emptyEmployeeForm,
  employeeToForm,
  formPayload,
  updatePayload,
  type EmployeeForm,
  type EmployeeSummary,
} from "@/components/rh/employee-detail/employee-form";
import { LoansSection } from "@/components/rh/employee-detail/loans-section";
import {
  LoginFields,
  LoginSection,
  emptyLoginForm,
  loginFormValid,
  type LoginForm,
} from "@/components/rh/employee-detail/login-section";
import { Checkbox } from "@/components/ui/checkbox";
import { useCan } from "@/hooks/use-can";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { getErrorMessage } from "@/lib/errors";
import { formatCentsInput } from "@/lib/rh/money";

export type { EmployeeSummary };

export function EmployeeCreateDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const createEmployee = useMutation(api.employees.create);
  const createLogin = useAction(api.employees.createLogin);
  const canCreateLogin = useCan("rh.funcionarios.login");
  const [form, setForm] = useState<EmployeeForm>(emptyEmployeeForm);
  const [withLogin, setWithLogin] = useState(true);
  const [login, setLogin] = useState<LoginForm>(() => emptyLoginForm("", false));
  // Login sugerido pelo nome até a pessoa mexer nele.
  const [loginTouched, setLoginTouched] = useState(false);

  function handleOpenChange(next: boolean) {
    if (next) {
      setForm(emptyEmployeeForm);
      setWithLogin(true);
      setLogin(emptyLoginForm("", false));
      setLoginTouched(false);
    }
    onOpenChange(next);
  }
  const [submitting, setSubmitting] = useState(false);
  const hasCpf = form.cpf.trim() !== "";
  const loginForm: LoginForm = loginTouched
    ? login
    : { ...emptyLoginForm(form.name, hasCpf), password: login.password };
  // Quem já entra desligado tem a ficha arquivada, que não aceita login.
  const canHaveLogin = canCreateLogin && form.status !== "terminated";
  const creatingLogin = canHaveLogin && withLogin;

  async function handleCreate() {
    if (!form.name.trim()) {
      toast.error("Informe o nome");
      return;
    }
    if (creatingLogin && !loginFormValid(loginForm)) {
      toast.error("Informe o login e uma senha com pelo menos 8 caracteres");
      return;
    }
    setSubmitting(true);
    let employeeId;
    try {
      employeeId = await createEmployee(formPayload(form));
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao criar funcionário"));
      setSubmitting(false);
      return;
    }
    try {
      if (creatingLogin) {
        await createLogin({
          employeeId,
          username: normalizeUsername(loginForm.username),
          password: loginForm.password,
          clocksIn: loginForm.clocksIn && hasCpf,
        });
        toast.success("Funcionário e login criados");
      } else {
        toast.success("Funcionário criado");
      }
      onOpenChange(false);
    } catch (error) {
      // A ficha ficou: o login pode ser criado de novo pelo detalhe dela.
      toast.error(
        `Funcionário criado, mas o login não: ${getErrorMessage(error, "erro ao criar o login")}. Crie pelo detalhe da ficha.`
      );
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Novo funcionário</DialogTitle>
        </DialogHeader>
        <EmployeeFields form={form} setForm={setForm} />
        {canHaveLogin ? (
          <div className="grid gap-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox
                checked={withLogin}
                onCheckedChange={(checked) => setWithLogin(checked === true)}
              />
              Criar o login junto
            </label>
            {withLogin ? (
              <LoginFields
                idPrefix="new-employee-login"
                form={loginForm}
                setForm={(next) => {
                  setLoginTouched(true);
                  setLogin(next);
                }}
                hasCpf={hasCpf}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                Todo funcionário precisa de um login para bater ponto e usar o app. Dá para criar
                depois, pelo detalhe da ficha.
              </p>
            )}
          </div>
        ) : null}
        <DialogFooter>
          <Button onClick={() => void handleCreate()} disabled={submitting}>
            Criar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function EmployeeDetailDialog({
  employee,
}: {
  employee: EmployeeSummary;
}) {
  const updateEmployee = useMutation(api.employees.update);
  const archiveEmployee = useMutation(api.employees.archive);
  const restoreEmployee = useMutation(api.employees.restore);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => employeeToForm(employee));
  const [submitting, setSubmitting] = useState(false);

  function handleOpen(next: boolean) {
    setOpen(next);
    if (next) {
      setForm(employeeToForm(employee));
      setEditing(false);
    }
  }

  async function handleSave() {
    setSubmitting(true);
    try {
      await updateEmployee({ employeeId: employee._id, ...updatePayload(form) });
      toast.success(
        form.status === "terminated"
          ? "Funcionário desligado: ficha arquivada e sem marcação de ponto"
          : "Funcionário atualizado"
      );
      setEditing(false);
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao atualizar funcionário"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Pencil />
        Detalhe
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {employee.name}
            <Badge variant={employee.archivedAt ? "secondary" : "default"}>
              {employee.archivedAt
                ? "Arquivado"
                : STATUS_LABEL[employee.status]}
            </Badge>
          </DialogTitle>
        </DialogHeader>
        {editing ? (
          <EmployeeFields form={form} setForm={setForm} />
        ) : (
          <div className="grid gap-3 text-sm">
            <p>
              <span className="text-muted-foreground">Código:</span>{" "}
              {employee.code ?? "—"}
            </p>
            <p>
              <span className="text-muted-foreground">Equipe:</span>{" "}
              {STAFF_GROUP_LABELS[employee.staffGroup]}
            </p>
            <p>
              <span className="text-muted-foreground">Cargo:</span>{" "}
              {employee.jobTitle ?? "—"}
            </p>
            <p>
              <span className="text-muted-foreground">CPF:</span>{" "}
              {formatTaxId(employee.cpf) ?? "—"}
            </p>
            <p>
              <span className="text-muted-foreground">Vínculo:</span>{" "}
              {employee.employmentType
                ? EMPLOYMENT_TYPE_LABELS[employee.employmentType]
                : "CLT (não informado)"}
              {!entersPayroll(employee.employmentType) ? (
                <span className="ml-2 text-muted-foreground">fora da folha</span>
              ) : null}
            </p>
            <p>
              <span className="text-muted-foreground">PIS:</span>{" "}
              {formatPis(employee.pis) ?? "—"}
              <span className="ml-4 text-muted-foreground">RG:</span>{" "}
              {employee.rg ?? "—"}
            </p>
            <p>
              <span className="text-muted-foreground">CTPS:</span>{" "}
              {describeCtps(employee) ?? "—"}
            </p>
            <p>
              <span className="text-muted-foreground">Pagamento:</span>{" "}
              {PAYMENT_METHOD_LABEL[employee.paymentMethod]}
            </p>
            <p>
              <span className="text-muted-foreground">Salário base:</span>{" "}
              {formatCentsInput(employee.baseSalaryCents)}
            </p>
            <p>
              <span className="text-muted-foreground">Benefícios:</span>{" "}
              {describeBenefits(employee)}
            </p>
            {!employee.archivedAt ? (
              <>
                <LoginSection employee={employee} />
                <LoansSection employee={employee} />
                <AlimonySection employee={employee} />
              </>
            ) : null}
          </div>
        )}
        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex gap-2">
            {employee.archivedAt ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void restoreEmployee({ employeeId: employee._id })
                    .then(() => toast.success("Funcionário restaurado"))
                    .catch((error) =>
                      toast.error(
                        getErrorMessage(error, "Erro ao restaurar funcionário")
                      )
                    )
                }
              >
                <RotateCcw />
                Restaurar
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  void archiveEmployee({ employeeId: employee._id })
                    .then(() => {
                      toast.success("Funcionário arquivado");
                      setOpen(false);
                    })
                    .catch((error) =>
                      toast.error(
                        getErrorMessage(error, "Erro ao arquivar funcionário")
                      )
                    )
                }
              >
                <Archive />
                Arquivar
              </Button>
            )}
          </div>
          {editing ? (
            <Button onClick={() => void handleSave()} disabled={submitting}>
              Salvar
            </Button>
          ) : (
            !employee.archivedAt && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                Editar
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export { STATUS_LABEL };
