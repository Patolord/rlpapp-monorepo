import { LIVE_LOCATION_MAX_STRETCH_MS } from "@rlpapp/shared/rh/liveLocation";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";

import { WhatsAppContactButton } from "@/components/whatsapp-contact-button";

const EMAIL_USER = "rlpeng";
const EMAIL_DOMAIN = "rlpeng.com.br";

// O prazo da parada automática da localização em serviço é o do sistema.
const MAX_STRETCH_HOURS = LIVE_LOCATION_MAX_STRETCH_MS / (60 * 60 * 1000);

export const Route = createFileRoute("/politica-privacidade")({
  staticData: { semScripts: true },
  head: () => ({
    meta: [
      { title: "Política de Privacidade | RLP Engenharia" },
      {
        name: "description",
        content:
          "Como a RLP Engenharia trata dados pessoais no app e no sistema web, em conformidade com a LGPD.",
      },
      { name: "robots", content: "index, follow" },
    ],
  }),
  component: PoliticaPrivacidadePage,
});

function PoliticaPrivacidadePage() {
  const email = useMemo(() => `${EMAIL_USER}@${EMAIL_DOMAIN}`, []);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-6 py-4">
          <img
            src="/logo.jpg"
            alt="RLP Engenharia"
            className="size-10 rounded-lg object-cover"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">
              RLP Engenharia
            </p>
            <p className="truncate text-sm text-muted-foreground">
              App e sistema de campo
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-10 sm:py-14">
        <p className="text-sm text-muted-foreground">
          <Link
            to="/"
            className="text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Voltar ao login
          </Link>
        </p>

        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-foreground">
          Política de Privacidade
        </h1>
        <p className="mt-2 text-base text-muted-foreground">
          Última atualização: 14 de dezembro de 2026
        </p>

        <div className="mt-10 space-y-10 text-base leading-relaxed text-foreground">
          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">1. Quem somos</h2>
            <p>
              A RLP Engenharia e Instalações Ltda. (“RLP Engenharia”, “nós”)
              opera o aplicativo móvel RLP Engenharia e o sistema web em{" "}
              <a
                href="https://app.rlpeng.com.br"
                className="text-primary underline-offset-4 hover:underline"
              >
                app.rlpeng.com.br
              </a>
              . Esta política descreve como tratamos dados pessoais de
              colaboradores, operadores e demais usuários autorizados, em
              conformidade com a Lei Geral de Proteção de Dados (LGPD — Lei nº
              13.709/2018).
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">2. Dados que coletamos</h2>
            <p>Podemos tratar as seguintes categorias de dados:</p>
            <ul className="list-disc space-y-2 pl-6">
              <li>
                <strong>Conta e identificação:</strong> nome, e-mail, nome de
                usuário e dados de autenticação (via Clerk).
              </li>
              <li>
                <strong>Dados profissionais:</strong> cargo, departamento, obras
                e registros de instalação ou manutenção.
              </li>
              <li>
                <strong>Câmera e fotos:</strong> imagens capturadas ou
                selecionadas da galeria para anexar a registros de campo, e
                leitura de QR codes de equipamentos.
              </li>
              <li>
                <strong>Ponto (só de quem marca ponto pelo app):</strong>{" "}
                horário de cada marcação, localização (GPS) e sua precisão no
                momento da marcação, foto tirada na hora, obra identificada
                pela localização, modelo do aparelho, versão do app e o que
                você informar no app (por exemplo, um horário esquecido).
              </li>
              <li>
                <strong>
                  Localização em serviço (só de quem a empresa habilitou e já
                  deu ciência no app):
                </strong>{" "}
                a sua última posição (GPS), a precisão e o horário da leitura,
                enquanto você está em serviço, e o registro da sua ciência do
                aviso (data, modelo do aparelho e versão do app). Os detalhes
                estão na seção 5.
              </li>
              <li>
                <strong>Dados de uso:</strong> ações no app e no sistema
                necessárias à operação (por exemplo, movimentações de estoque e
                histórico de equipamentos).
              </li>
            </ul>
            <p>
              Sem a “Localização em serviço”, que é o caso de todos até a
              empresa ligá-la para a pessoa, a localização é lida somente com o
              app aberto e a seu pedido: na tela de marcação de ponto, enviada
              junto com a marcação, e, para quem configura o ponto, ao tocar em
              “Usar minha localização” para cadastrar a cerca de uma obra (aí
              ela vira a posição da obra, não um registro seu). Nesse caso o
              app não acompanha sua localização em segundo plano, fora das
              marcações, nos intervalos ou fora da jornada.
            </p>
            <p>
              Com a “Localização em serviço” ligada pela empresa e depois da
              sua ciência no app, a localização também é lida com o app
              fechado ou em segundo plano, mas só enquanto você está em
              serviço: nunca no almoço, nas folgas ou fora do expediente
              (seção 5).
            </p>
            <p>O microfone do dispositivo não é utilizado.</p>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">3. Por que usamos esses dados</h2>
            <ul className="list-disc space-y-2 pl-6">
              <li>Autenticar usuários e controlar o acesso ao sistema</li>
              <li>Registrar instalações, manutenções e fotos de campo</li>
              <li>
                Registrar a jornada de trabalho e em qual obra cada marcação de
                ponto foi feita
              </li>
              <li>
                Saber onde a equipe de campo está durante o expediente, para
                organizar os atendimentos, dar suporte e cuidar da segurança
                de quem trabalha em obra (só com a “Localização em serviço”)
              </li>
              <li>Identificar equipamentos por QR code</li>
              <li>Operar estoque, compras e painéis de obra</li>
              <li>Cumprir obrigações legais e de segurança</li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">4. Permissões do aplicativo</h2>
            <ul className="list-disc space-y-2 pl-6">
              <li>
                <strong>Câmera:</strong> ler QR codes, fotografar instalações
                ou manutenções e tirar a foto da marcação de ponto.
              </li>
              <li>
                <strong>Localização (durante o uso do app):</strong>{" "}
                identificar em qual obra a marcação de ponto foi feita. Para
                quem não tem a “Localização em serviço”, nunca é lida em
                segundo plano.
              </li>
              <li>
                <strong>Localização com o app fechado ou em segundo plano:</strong>{" "}
                usada só por quem tem a “Localização em serviço” ligada pela
                empresa, depois da ciência do aviso, e só enquanto a pessoa
                está em serviço. Enquanto isso acontece, o Android mostra uma
                notificação fixa e o iPhone, o indicador de localização.
              </li>
              <li>
                <strong>Galeria / fotos:</strong> anexar imagens já existentes
                aos registros.
              </li>
            </ul>
            <p>
              Essas permissões são opcionais no sistema operacional, mas
              necessárias para as funções de campo correspondentes. Você pode
              revogá-las nas configurações do aparelho. Sem a permissão de
              localização, a “Localização em serviço” não compartilha nada. Na
              versão atual do app,
              sem foto ou localização a marcação de ponto continua possível e
              fica com um alerta para o RH conferir; versões anteriores do app
              pedem a foto e a localização antes de liberar a marcação, então
              atualize o app.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">5. Controle de ponto pelo app</h2>
            <ul className="list-disc space-y-2 pl-6">
              <li>
                <strong>Quando coletamos:</strong> os dados da marcação
                (horário, localização e foto), só no momento em que você
                registra o ponto. A marcação não acompanha você depois disso;
                a posição durante o serviço só é lida para quem tem a
                “Localização em serviço”, descrita logo abaixo.
              </li>
              <li>
                <strong>Para quê:</strong> registrar a jornada, saber em qual
                obra cada marcação foi feita e permitir que o RH confira quem
                marcou (foto).
              </li>
              <li>
                <strong>Quem vê:</strong> apenas os usuários com a permissão
                “Ver ponto” (o RH e quem recebeu essa permissão individualmente,
                como um encarregado); a foto só é entregue a eles. Você vê suas
                marcações e comprovantes em “Minhas marcações”.
              </li>
              <li>
                <strong>Integridade:</strong> cada marcação recebe um número
                sequencial (NSR) e um código de verificação (hash) no
                comprovante, e nunca é alterada ou apagada. Ajustes do RH ficam
                registrados ao lado da marcação, com motivo e autor.
              </li>
              <li>
                <strong>Correção:</strong> se esquecer de marcar, informe o
                horário no app (“Horário esquecido”); o RH confere e decide. A
                marcação original não muda.
              </li>
              <li>
                <strong>Por quanto tempo:</strong> os registros de ponto
                (horário, localização e foto) são guardados pelo prazo exigido
                pela legislação trabalhista e para a defesa em eventuais
                processos, inclusive depois do fim do contrato ou da exclusão
                da conta.
              </li>
            </ul>

            <h3 className="pt-3 text-xl font-semibold">
              Localização em serviço
            </h3>
            <p>
              É um recurso à parte do registro de ponto: mostra à empresa onde
              a equipe de campo está durante o expediente, para organizar os
              atendimentos, dar suporte e cuidar da segurança. Marcar o ponto
              nunca depende dele.
            </p>
            <ul className="list-disc space-y-2 pl-6">
              <li>
                <strong>Para quem:</strong> só para os colaboradores que a
                empresa habilitou, e só depois que a pessoa lê o aviso no app
                e dá ciência. Antes disso, nada é enviado.
              </li>
              <li>
                <strong>Quando:</strong> só enquanto você está em serviço.
                Começa quando você marca a entrada (ou a volta do almoço) e
                termina quando você marca a saída para o almoço ou o fim do
                expediente. Nunca no almoço, nas folgas ou fora do expediente.
              </li>
              <li>
                <strong>Parada automática:</strong> se você esquecer de marcar
                a saída, o compartilhamento para sozinho {MAX_STRETCH_HOURS}{" "}
                horas depois da
                última marcação e nunca passa da meia-noite.
              </li>
              <li>
                <strong>O que fica guardado:</strong> apenas a sua última
                posição. Cada atualização substitui a anterior, e a posição é
                apagada quando o serviço termina. Não guardamos o trajeto nem
                um histórico de posições.
              </li>
              <li>
                <strong>Como você percebe:</strong> enquanto compartilha, o
                celular mostra uma notificação fixa (Android) ou o indicador
                de localização (iPhone), e a tela de ponto do app informa, a
                qualquer momento, se a localização está sendo compartilhada.
              </li>
              <li>
                <strong>Quem vê:</strong> só as pessoas da empresa autorizadas
                a acompanhar a equipe, com a permissão “Ver localização da
                equipe em serviço” (o RH, a diretoria, a administração do sistema
                e quem a recebeu individualmente).
              </li>
              <li>
                <strong>Base legal:</strong> legítimo interesse do empregador
                (LGPD, art. 7º, IX), e não a obrigação legal e o contrato que
                sustentam os registros de ponto (seção 6).
              </li>
              <li>
                <strong>Seus direitos:</strong> você pode pedir acesso a esses
                dados ou se opor ao compartilhamento falando com o RH ou pelo
                contato da seção 11.
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">6. Base legal</h2>
            <p>O tratamento se fundamenta, conforme o caso, em:</p>
            <ul className="list-disc space-y-2 pl-6">
              <li>
                <strong>Execução de contrato</strong> ou de procedimentos
                preliminares (prestação do serviço interno)
              </li>
              <li>
                <strong>Cumprimento de obrigação legal</strong> e{" "}
                <strong>execução do contrato de trabalho</strong> no registro
                da jornada (CLT, art. 74), incluindo o horário, a localização e
                a foto de cada marcação de ponto
              </li>
              <li>
                <strong>Legítimo interesse</strong> na operação segura das obras
                e em saber em qual obra cada equipe está
              </li>
              <li>
                <strong>Legítimo interesse do empregador</strong> (LGPD, art.
                7º, IX) na “Localização em serviço”: organizar os atendimentos,
                dar suporte e cuidar da segurança da equipe de campo durante o
                expediente. É uma base diferente da dos registros de ponto
                (obrigação legal e contrato de trabalho), e você pode se opor a
                esse tratamento (seção 9)
              </li>
              <li>
                <strong>Obrigação legal</strong> quando a lei exigir retenção
              </li>
              <li>
                <strong>Consentimento</strong> para o uso da câmera e da galeria
                nos registros de campo
              </li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">7. Compartilhamento</h2>
            <p>
              Não vendemos dados pessoais. Compartilhamos apenas com
              prestadores essenciais à operação, sob contrato:
            </p>
            <ul className="list-disc space-y-2 pl-6">
              <li>Clerk, para autenticação</li>
              <li>Convex, para banco de dados e armazenamento de arquivos</li>
              <li>Vercel, para hospedagem do sistema web</li>
              <li>Expo, para o envio de notificações ao celular</li>
              <li>Autoridades, quando houver obrigação legal</li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">8. Segurança e retenção</h2>
            <p>
              Usamos HTTPS, controle de acesso por perfil e armazenamento de
              sessão no dispositivo de forma segura. Os dados ficam retidos
              enquanto a conta estiver ativa e pelo prazo necessário às
              finalidades ou às obrigações legais (os registros de ponto
              seguem o prazo descrito na seção 5). A posição da “Localização em
              serviço” não entra nessa retenção: só a última fica guardada, e
              ela é apagada quando o serviço termina. O registro de que você
              deu ciência do aviso é mantido.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">9. Seus direitos</h2>
            <p>Nos termos da LGPD, você pode:</p>
            <ul className="list-disc space-y-2 pl-6">
              <li>Confirmar a existência de tratamento e acessar seus dados</li>
              <li>Ver suas marcações de ponto e comprovantes no app</li>
              <li>Corrigir dados incompletos ou desatualizados</li>
              <li>Solicitar anonimização, bloqueio ou eliminação</li>
              <li>Solicitar portabilidade, quando aplicável</li>
              <li>
                Opor-se à “Localização em serviço” e pedir acesso aos dados
                dela, falando com o RH ou pelo contato da seção 11
              </li>
              <li>Revogar o consentimento das permissões do aparelho</li>
              <li>Pedir a exclusão da conta</li>
            </ul>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">10. Exclusão de conta</h2>
            <p>
              Para excluir sua conta e os dados associados, envie um pedido para{" "}
              <a
                href={`mailto:${email}`}
                className="text-primary underline-offset-4 hover:underline"
              >
                {email}
              </a>{" "}
              com o assunto “Exclusão de conta — app RLP”. Atenderemos em até 15
              dias, salvo obrigação legal de retenção.
            </p>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">11. Contato do controlador</h2>
            <div className="rounded-xl border border-border bg-card p-6 shadow-sm">
              <p className="font-semibold">RLP Engenharia e Instalações Ltda.</p>
              <p className="mt-2 text-muted-foreground">
                Rua Melo Palheta, 172 — Água Branca
                <br />
                São Paulo — SP, 05002-030
              </p>
              <p className="mt-3">
                E-mail:{" "}
                <a
                  href={`mailto:${email}`}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {email}
                </a>
              </p>
              <p className="mt-3">
                <WhatsAppContactButton />
              </p>
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-2xl font-semibold">12. Alterações</h2>
            <p>
              Podemos atualizar esta política a qualquer momento. A versão
              vigente será sempre esta página, com a data de atualização no
              topo. O uso continuado do app após a publicação constitui ciência
              da nova versão.
            </p>
          </section>
        </div>
      </main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-3xl flex-wrap gap-x-6 gap-y-2 px-6 py-4 text-sm text-muted-foreground">
          <Link
            to="/suporte"
            className="text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Suporte
          </Link>
          <Link
            to="/excluir-conta"
            className="text-primary underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Exclusão de conta
          </Link>
        </div>
      </footer>
    </div>
  );
}
