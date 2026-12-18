import { defineComponent } from "convex/server";

/**
 * Upcraft Time REP-P: o REP-P (Portaria MTP nº 671/2021) como componente Convex.
 * Tem tabelas próprias e não lê nada do app que o instala: quem marca é
 * identificado por um id externo (o usuário do app), com o nome e o CPF que o
 * app informa; as obras com cerca chegam como dados; a autenticação, as
 * permissões, a auditoria e os avisos por push ficam no app.
 *
 * A assinatura ICP-Brasil (comprovante, AFD, AEJ e espelho) precisa do
 * `node:crypto`, que os componentes não têm: é a biblioteca
 * `@upcraft/ponto/signing`, chamada de uma action Node do app.
 */
const component = defineComponent("ponto");

export default component;
