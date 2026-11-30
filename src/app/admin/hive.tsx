import { useState } from "react";
import { Alert, Share, Text, Platform } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { AdminScreen, Pending } from "../../components/AdminScreen";
import { Empty } from "../../components/AppScreen";
import { NotDiagnosis } from "../../components/NotDiagnosis";
import { Fold } from "../../components/ui/Fold";
import { Badge, Button, Card, Field, Label, Row } from "../../components/ui";
import { useTheme } from "../../components/ui/theme";
import {
  adminNodeStatus,
  canDo,
  computerLines,
  linkNode,
  messageWarnings,
  NodeConflict,
  nodeOf,
  renameAnyHive,
  unlinkNode,
  userDetail,
  userTitle,
  type Access,
  type AdminHive,
  type AdminMicrophone,
} from "../../services/Admin";
import { ageText, isLearning, normalizeDevEui } from "../../services/EdgeVerdicts";
import { adminClient, adminServerUrl } from "../../state/adminClient";
import { useRemote } from "../../state/useRemote";
import { useTask } from "../../state/useTask";
import { useDoneSound } from "../../state/useDoneSound";

/** One hive of any account: its name and everything to connect its node. */
export default function AdminHiveScreen() {
  const { user, hive: hiveId } = useLocalSearchParams<{
    user: string;
    hive: string;
  }>();
  const detail = useRemote(`user:${user}`, () =>
    userDetail(adminClient(), user),
  );
  const apiary = detail.data?.apiaries.find((a) =>
    a.hives.some((h) => h.id === hiveId),
  );
  const hive = apiary?.hives.find((h) => h.id === hiveId);
  return (
    <AdminScreen title={hive?.code ?? "Colmena"}>
      {(access) => (
        <>
          <Pending
            error={detail.error}
            waiting={!detail.data}
            retry={detail.retry}
          />
          {detail.data && !hive ? <Empty>La colmena ya no existe.</Empty> : null}
          {detail.data && apiary && hive ? (
            <>
              <Label muted>
                {userTitle(detail.data.user)} · {apiary.name}
              </Label>
              <Configure
                // A fresh screen if another hive is ever shown here.
                key={hive.id}
                hive={hive}
                access={access}
                onChanged={detail.retry}
              />
            </>
          ) : null}
        </>
      )}
    </AdminScreen>
  );
}

function Configure({
  hive,
  access,
  onChanged,
}: {
  hive: AdminHive;
  access: Access;
  onChanged: () => void;
}) {
  const node = nodeOf(hive);
  return (
    <>
      {canDo(access, "manage_apiaries") ? (
        <NameCard hive={hive} onChanged={onChanged} />
      ) : null}
      <NodeCard
        hive={hive}
        node={node}
        allowed={canDo(access, "manage_nodes")}
        onChanged={onChanged}
      />
      {node?.dev_eui ? (
        <>
          <ComputerCard devEui={node.dev_eui} />
          <CheckCard hive={hive} node={node} />
        </>
      ) : null}
      <Fold title="Conexiones del equipo" testID="fold-wiring">
        <Card style={{ padding: 16, gap: 8 }}>
          <Fact
            name="Micrófono INMP441 (I2S)"
            value="SCK → GPIO14 · WS → GPIO15 · SD → GPIO32 · VDD → 3V3 · GND → GND"
          />
          <Fact name="Radio LoRa (SPI)" value="Todavía sin módulo" />
          <Fact name="Envío actual" value="Por USB, desde una computadora" />
          <Label muted size={12}>
            Vienen fijos en el firmware del nodo: no se cambian desde la app.
          </Label>
        </Card>
      </Fold>
    </>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <Label>
      <Label muted>{name}: </Label>
      {value}
    </Label>
  );
}

function NameCard({
  hive,
  onChanged,
}: {
  hive: AdminHive;
  onChanged: () => void;
}) {
  const task = useTask(),
    done = useDoneSound();
  const [draft, setDraft] = useState<string | null>(null);
  const name = draft ?? hive.code;
  return (
    <Card style={{ padding: 16, gap: 12 }}>
      <Field
        testID="admin-hive-name"
        label="Nombre de la colmena"
        value={name}
        onChangeText={setDraft}
        maxLength={40}
      />
      <Button
        label="Guardar nombre"
        variant="secondary"
        disabled={!name.trim() || name.trim() === hive.code}
        loading={task.busy}
        onPress={() =>
          task.run(async () => {
            await renameAnyHive(adminClient(), hive.id, name);
            setDraft(null);
            done();
            onChanged();
          }, "Nombre guardado")
        }
      />
      {task.message ? (
        <Label accessibilityLiveRegion="polite">{task.message}</Label>
      ) : null}
    </Card>
  );
}

function NodeCard({
  hive,
  node,
  allowed,
  onChanged,
}: {
  hive: AdminHive;
  node: AdminMicrophone | undefined;
  allowed: boolean;
  onChanged: () => void;
}) {
  const task = useTask(),
    done = useDoneSound();
  const [typed, setTyped] = useState(""),
    [changing, setChanging] = useState(false);
  const finish = () => {
    setTyped("");
    setChanging(false);
    done();
    task.setMessage("Nodo vinculado a esta colmena");
    onChanged();
  };
  const link = (devEui: string, replace: boolean) =>
    task.run(async () => {
      try {
        await linkNode(adminClient(), hive.id, devEui, replace);
      } catch (error) {
        if (!(error instanceof NodeConflict) || replace) throw error;
        // Nothing was changed: the server waits for a yes.
        Alert.alert(
          "¿Mover el nodo?",
          `${error.message} Si sigues, el nodo queda solo en ${hive.code}, y el que tuviera esta colmena se suelta.`,
          [
            { text: "Cancelar", style: "cancel" },
            { text: "Sí, mover", onPress: () => void link(devEui, true) },
          ],
        );
        return;
      }
      finish();
    });
  const submit = () => {
    let devEui: string;
    try {
      devEui = normalizeDevEui(typed);
    } catch (error) {
      task.setMessage(error instanceof Error ? error.message : String(error));
      return;
    }
    void link(devEui, false);
  };
  const confirmUnlink = () =>
    Alert.alert(
      "Desvincular el nodo",
      `${hive.code} dejará de recibir sus mensajes. Los que ya llegaron se conservan.`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Desvincular",
          style: "destructive",
          onPress: () =>
            void task.run(async () => {
              await unlinkNode(adminClient(), hive.id);
              done();
              onChanged();
            }, "Nodo desvinculado"),
        },
      ],
    );
  const asking = allowed && (!node || changing);
  return (
    <Card style={{ padding: 16, gap: 12 }}>
      <Label bold accessibilityRole="header">
        1. {node ? "Nodo asignado" : "Asignar el nodo"}
      </Label>
      {node ? (
        <>
          <Fact name="DevEUI" value={(node.dev_eui ?? "").toUpperCase()} />
          <Fact
            name="Firmware y muestreo"
            value={`${node.firmware_version} · ${node.sampling_rate_hz / 1000} kHz`}
          />
          {node.registered ? null : (
            <Label tone="warning">
              El servidor no lo tiene registrado para este dueño: vuelve a
              vincularlo.
            </Label>
          )}
        </>
      ) : null}
      {asking ? (
        <>
          <Field
            testID="admin-dev-eui"
            label="DevEUI del nodo"
            placeholder="70B3D57ED0000001"
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={32}
            value={typed}
            onChangeText={(text) => {
              setTyped(text);
              task.setMessage(null);
            }}
          />
          <Button
            testID="admin-link"
            label="Vincular a esta colmena"
            icon="link"
            loading={task.busy}
            disabled={!typed.trim()}
            onPress={submit}
          />
        </>
      ) : null}
      {allowed && node ? (
        <>
          <Button
            label={changing ? "Cancelar el cambio" : "Cambiar de nodo"}
            variant="secondary"
            disabled={task.busy}
            onPress={() => {
              setChanging(!changing);
              setTyped("");
            }}
          />
          {!node.registered ? (
            <Button
              label="Registrar este nodo otra vez"
              variant="secondary"
              loading={task.busy}
              onPress={() => void link(node.dev_eui ?? "", false)}
            />
          ) : null}
          <Button
            label="Desvincular"
            variant="ghost"
            disabled={task.busy}
            onPress={confirmUnlink}
          />
        </>
      ) : null}
      {allowed ? null : (
        <Label muted>No tienes permiso para configurar nodos.</Label>
      )}
      {task.message ? (
        <Label accessibilityLiveRegion="polite">{task.message}</Label>
      ) : null}
    </Card>
  );
}

function ComputerCard({ devEui }: { devEui: string }) {
  const { colors } = useTheme();
  const server = adminServerUrl();
  const lines = server ? computerLines(server, devEui) : null;
  return (
    <Card style={{ padding: 16, gap: 12 }}>
      <Label bold accessibilityRole="header">
        2. Conectar la computadora
      </Label>
      {lines ? (
        <>
          <Label>
            Pon estas dos líneas en tools/edge-ai/data/nodo.cmd:
          </Label>
          <Text
            selectable
            testID="admin-computer-lines"
            style={{
              fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
              fontSize: 12,
              lineHeight: 18,
              color: colors.text,
              backgroundColor: colors.soft,
              borderRadius: 8,
              padding: 12,
            }}
          >
            {lines}
          </Text>
          <Button
            label="Compartir las dos líneas"
            icon="share"
            variant="secondary"
            onPress={() => void Share.share({ message: lines }).catch(() => {})}
          />
        </>
      ) : (
        <Label muted>Esta versión no tiene la dirección del servidor.</Label>
      )}
      <Label muted size={12}>
        Conecta el ESP32 por USB y abre conectar_nodo.cmd. La clave del envío se
        escribe solo en esa ventana, nunca en la app.
      </Label>
    </Card>
  );
}

function CheckCard({
  hive,
  node,
}: {
  hive: AdminHive;
  node: AdminMicrophone;
}) {
  const status = adminNodeStatus(hive);
  const last = node.last_message;
  const warnings = last ? messageWarnings(last) : [];
  return (
    <Card style={{ padding: 16, gap: 8 }}>
      <Row style={{ flexWrap: "wrap", rowGap: 6 }}>
        <Label bold accessibilityRole="header" style={{ flexGrow: 1 }}>
          3. Comprobar
        </Label>
        <Badge label={status.label} tone={status.tone} />
      </Row>
      {last ? (
        <>
          <Fact name="Último mensaje" value={ageText(last.recorded_at)} />
          {isLearning(last) ? null : (
            <Fact
              name="Confianza"
              value={`${Math.round(last.confidence * 100)} %`}
            />
          )}
          <Fact
            name="Temperatura"
            value={
              last.temperature_c === null
                ? "Sin sensor"
                : `${last.temperature_c.toFixed(1).replace(".", ",")} °C`
            }
          />
          <Fact
            name="Avisos del nodo"
            value={warnings.length ? warnings.join(", ") : "Ninguno"}
          />
          {status.label === "Sonido diferente" ? <NotDiagnosis /> : null}
        </>
      ) : (
        <Label>Esperando el primer mensaje.</Label>
      )}
      <Label muted size={12}>
        Desliza hacia abajo para actualizar.
      </Label>
    </Card>
  );
}
