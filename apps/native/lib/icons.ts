// Ícones das áreas do técnico (Phosphor). Um import por arquivo: o índice do
// pacote levaria os mais de 1.500 ícones para dentro do app.
import { DotsThreeIcon } from "phosphor-react-native/src/icons/DotsThree";
import { MagnifyingGlassIcon } from "phosphor-react-native/src/icons/MagnifyingGlass";
import { PlusIcon } from "phosphor-react-native/src/icons/Plus";
import { SnowflakeIcon } from "phosphor-react-native/src/icons/Snowflake";

export { ArrowLeftIcon } from "phosphor-react-native/src/icons/ArrowLeft";
export { BellIcon } from "phosphor-react-native/src/icons/Bell";
export { BuildingsIcon } from "phosphor-react-native/src/icons/Buildings";
export { CalendarBlankIcon } from "phosphor-react-native/src/icons/CalendarBlank";
export { CalendarCheckIcon } from "phosphor-react-native/src/icons/CalendarCheck";
export { CameraIcon } from "phosphor-react-native/src/icons/Camera";
export { CaretDownIcon } from "phosphor-react-native/src/icons/CaretDown";
export { CaretRightIcon } from "phosphor-react-native/src/icons/CaretRight";
export { CheckCircleIcon } from "phosphor-react-native/src/icons/CheckCircle";
export { CircleIcon } from "phosphor-react-native/src/icons/Circle";
export { ClipboardTextIcon } from "phosphor-react-native/src/icons/ClipboardText";
export { ClockIcon } from "phosphor-react-native/src/icons/Clock";
export { CloudArrowUpIcon } from "phosphor-react-native/src/icons/CloudArrowUp";
export { FileTextIcon } from "phosphor-react-native/src/icons/FileText";
export { ForkKnifeIcon } from "phosphor-react-native/src/icons/ForkKnife";
export { HouseIcon } from "phosphor-react-native/src/icons/House";
export { KeyboardIcon } from "phosphor-react-native/src/icons/Keyboard";
export { MapPinIcon } from "phosphor-react-native/src/icons/MapPin";
export { MapTrifoldIcon } from "phosphor-react-native/src/icons/MapTrifold";
export { NavigationArrowIcon } from "phosphor-react-native/src/icons/NavigationArrow";
export { PackageIcon } from "phosphor-react-native/src/icons/Package";
export { PhoneIcon } from "phosphor-react-native/src/icons/Phone";
export { PlayCircleIcon } from "phosphor-react-native/src/icons/PlayCircle";
export { PlayIcon } from "phosphor-react-native/src/icons/Play";
export { QrCodeIcon } from "phosphor-react-native/src/icons/QrCode";
export { SignInIcon } from "phosphor-react-native/src/icons/SignIn";
export { SignOutIcon } from "phosphor-react-native/src/icons/SignOut";
export { UserIcon } from "phosphor-react-native/src/icons/User";
export { UsersThreeIcon } from "phosphor-react-native/src/icons/UsersThree";
export { WarningIcon } from "phosphor-react-native/src/icons/Warning";
export { WifiSlashIcon } from "phosphor-react-native/src/icons/WifiSlash";
export { WrenchIcon } from "phosphor-react-native/src/icons/Wrench";
export { TrashIcon } from "phosphor-react-native/src/icons/Trash";
export { DownloadSimpleIcon } from "phosphor-react-native/src/icons/DownloadSimple";
export { QuestionIcon } from "phosphor-react-native/src/icons/Question";
export { ShieldCheckIcon } from "phosphor-react-native/src/icons/ShieldCheck";
export { ClockCounterClockwiseIcon } from "phosphor-react-native/src/icons/ClockCounterClockwise";
export { FolderOpenIcon } from "phosphor-react-native/src/icons/FolderOpen";
export { PencilLineIcon } from "phosphor-react-native/src/icons/PencilLine";
export { ChecksIcon } from "phosphor-react-native/src/icons/Checks";
export { PaperPlaneRightIcon } from "phosphor-react-native/src/icons/PaperPlaneRight";
export { ChatCircleDotsIcon } from "phosphor-react-native/src/icons/ChatCircleDots";
export { FlashlightIcon } from "phosphor-react-native/src/icons/Flashlight";

export { DotsThreeIcon, MagnifyingGlassIcon, PlusIcon, SnowflakeIcon };

// O preenchido destes vira uma mancha cheia: em destaque, ficam só mais grossos.
const LINE_ICONS: ReadonlySet<unknown> = new Set([DotsThreeIcon, MagnifyingGlassIcon, PlusIcon, SnowflakeIcon]);

/** Peso de um ícone em destaque: preenchido, ou grosso quando ele é só traço. */
export function solidWeight(icon: unknown): "fill" | "bold" {
  return LINE_ICONS.has(icon) ? "bold" : "fill";
}
