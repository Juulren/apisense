import { useState } from "react";
import { useLocalSearchParams } from "expo-router";
import { AdminScreen, Pending } from "../../../components/AdminScreen";
import { Empty } from "../../../components/AppScreen";
import { LinkRow } from "../../../components/LinkRow";
import {
  Badge,
  Button,
  Card,
  Icon,
  Label,
  Row,
  Segmented,
  Toggle,
} from "../../../components/ui";
import {
  adminNodeStatus,
  normalized,
  roleLabels,
  setAccess,
  userDetail,
  userTitle,
  type Access,
  type AdminDetail,
  type Permissions,
} from "../../../services/Admin";
import { adminClient } from "../../../state/adminClient";
import { useRemote } from "../../../state/useRemote";
import { useTask } from "../../../state/useTask";
import { useDoneSound } from "../../../state/useDoneSound";

export default function AdminUserScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const detail = useRemote(`user:${id}`, () => userDetail(adminClient(), id));
  return (
    <AdminScreen
      title={detail.data ? userTitle(detail.data.user) : "Usuario"}
    >
      {(access) => (
        <>
          <Pending
            error={detail.error}
            waiting={!detail.data}
            retry={detail.retry}
          />
          {detail.data ? (
            <Account
              detail={detail.data}
              access={access}
              onSaved={detail.retry}
            />
          ) : null}
        </>
      )}
    </AdminScreen>
  );
}

function Account({
  detail,
  access,
  onSaved,
}: {
  detail: AdminDetail;
  access: Access;
  onSaved: () => void;
}) {
  const { user, apiaries } = detail;
  // Held here, above the form's key, so "Permisos guardados" is not lost when
  // the form is rebuilt with the server's new answer.
  const task = useTask();
  return (
    <>
      <Label muted>{user.email ?? "Sin correo"}</Label>
      {user.role === "superadmin" ? (
        <Card style={{ padding: 16 }}>
          <Row>
            <Icon name="lock" size={22} />
            <Label style={{ flex: 1 }}>
              Superadministrador. Su rol no se puede cambiar ni borrar desde la
              app.
            </Label>
          </Row>
        </Card>
      ) : access.role === "superadmin" && user.permissions ? (
        <PermissionsForm
          // A fresh form once the server's answer changes.
          key={`${user.id}:${user.role}:${JSON.stringify(user.permissions)}`}
          userId={user.id}
          role={user.role}
          saved={user.permissions}
          task={task}
          onSaved={onSaved}
        />
      ) : (
        <Card style={{ padding: 16 }}>
          <Label>Rol: {roleLabels[user.role]}</Label>
        </Card>
      )}
      {apiaries.map((apiary) => (
        <ApiaryBlock key={apiary.id} userId={user.id} apiary={apiary} />
      ))}
      {apiaries.length ? null : <Empty>Sin apiarios.</Empty>}
    </>
  );
}

function ApiaryBlock({
  userId,
  apiary,
}: {
  userId: string;
  apiary: AdminDetail["apiaries"][number];
}) {
  return (
    <>
      <Label bold size={18} accessibilityRole="header">
        {apiary.name}
      </Label>
      {apiary.hives.map((hive) => {
        const status = adminNodeStatus(hive);
        return (
          <LinkRow
            key={hive.id}
            testID={`admin-hive-${hive.code}`}
            title={hive.code}
            caption={status.detail}
            label={`Abrir ${hive.code}, ${status.label}`}
            href={{
              pathname: "/admin/hive",
              params: { user: userId, hive: hive.id },
            }}
            badge={<Badge label={status.label} tone={status.tone} />}
          />
        );
      })}
      {apiary.hives.length ? null : <Label muted>Sin colmenas.</Label>}
    </>
  );
}

function PermissionsForm({
  userId,
  role,
  saved,
  task,
  onSaved,
}: {
  userId: string;
  role: "user" | "admin";
  saved: Permissions;
  task: ReturnType<typeof useTask>;
  onSaved: () => void;
}) {
  const done = useDoneSound();
  const [next, setNext] = useState<"user" | "admin">(role),
    [draft, setDraft] = useState<Permissions>(saved);
  const shown = normalized(next, draft);
  const changed =
    next !== role || JSON.stringify(shown) !== JSON.stringify(saved);
  const toggle = (key: keyof Permissions) => (value: boolean) => {
    setDraft({ ...shown, [key]: value });
    task.setMessage(null);
  };
  return (
    <Card style={{ padding: 16, gap: 12 }}>
      <Label bold accessibilityRole="header">
        Rol
      </Label>
      <Segmented
        value={next}
        onChange={(value) => {
          setNext(value);
          // A new administrator starts able to look, and nothing else.
          if (value === "admin" && !draft.can_view)
            setDraft({ ...draft, can_view: true });
          task.setMessage(null);
        }}
        options={[
          { value: "user", label: roleLabels.user },
          { value: "admin", label: roleLabels.admin },
        ]}
      />
      {next === "admin" ? (
        <>
          <Toggle
            testID="perm-view"
            label="Ver usuarios y apiarios"
            value={shown.can_view}
            onChange={toggle("can_view")}
          />
          {shown.can_view ? (
            <>
              <Toggle
                testID="perm-apiaries"
                label="Editar y eliminar apiarios y colmenas"
                value={shown.can_manage_apiaries}
                onChange={toggle("can_manage_apiaries")}
              />
              <Toggle
                testID="perm-nodes"
                label="Configurar nodos"
                value={shown.can_manage_nodes}
                onChange={toggle("can_manage_nodes")}
              />
            </>
          ) : (
            <Label muted size={12}>
              Sin «Ver», no puede hacer nada en administración.
            </Label>
          )}
        </>
      ) : null}
      <Button
        testID="perm-save"
        label="Guardar permisos"
        disabled={!changed}
        loading={task.busy}
        onPress={() =>
          task.run(async () => {
            await setAccess(adminClient(), userId, next, shown);
            done();
            onSaved();
          }, "Permisos guardados")
        }
      />
      {task.message ? (
        <Label accessibilityLiveRegion="polite">{task.message}</Label>
      ) : null}
    </Card>
  );
}
