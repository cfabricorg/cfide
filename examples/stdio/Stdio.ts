// CFabric's typed native ABI binds the C stdio function by its real symbol.
import type { Int32, NativeModule } from "cfabric:native";
import { NativeModuleRegistry } from "cfabric:native";

export interface Spec extends NativeModule {
    getchar(): Int32;
}

export default NativeModuleRegistry.getEnforcing<Spec>("");
