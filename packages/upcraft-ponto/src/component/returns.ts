/**
 * Validadores dos retornos das funções do componente, para o app declarar os
 * `returns` das funções públicas dele que repassam o resultado
 * (`@upcraft/ponto/returns`). Os ids das tabelas do componente vão como texto.
 */

export * from "./model/timeClockValidators";
export * from "./model/timeClockPunchValidators";
export * from "./model/timeClockFileValidators";
export { timeSheetViewValidator } from "./model/timeClockSheet";
