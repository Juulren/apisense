import { useEffect, useState } from "react";
import { AdminScreen, Pending } from "../../components/AdminScreen";
import { Empty } from "../../components/AppScreen";
import { LinkRow } from "../../components/LinkRow";
import { Badge, Field, Label } from "../../components/ui";
import {
  countsText,
  listUsers,
  roleLabels,
  USERS_PAGE,
  userTitle,
} from "../../services/Admin";
import { adminClient } from "../../state/adminClient";
import { useRemote } from "../../state/useRemote";

const SEARCH_DELAY_MS = 400;

export default function Administration() {
  const [search, setSearch] = useState(""),
    [asked, setAsked] = useState("");
  // Not one request per letter.
  useEffect(() => {
    const timer = setTimeout(() => setAsked(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);
  return (
    <AdminScreen title="Administración">
      {(access) => (
        <>
          {access.role === "superadmin" ? (
            <LinkRow
              testID="admin-reports"
              icon="bug-report"
              title="Reportes de fallas"
              caption="Lo que la gente reportó desde Ajustes"
              label="Reportes de fallas"
              href="/admin/reports"
            />
          ) : null}
          <Users search={search} asked={asked} onSearch={setSearch} />
        </>
      )}
    </AdminScreen>
  );
}

function Users({
  search,
  asked,
  onSearch,
}: {
  search: string;
  asked: string;
  onSearch: (text: string) => void;
}) {
  const users = useRemote(`users:${asked}`, () =>
    listUsers(adminClient(), asked),
  );
  return (
    <>
      <Field
        testID="admin-search"
        label="Buscar por nombre o correo"
        autoCapitalize="none"
        autoCorrect={false}
        value={search}
        onChangeText={onSearch}
      />
      <Pending
        error={users.error}
        waiting={!users.data}
        retry={users.retry}
      />
      {users.data?.map((user) => {
        const title = userTitle(user);
        // The address only helps when there is no name to tell people apart.
        const counts = countsText(user.apiary_count, user.hive_count);
        const caption =
          user.display_name || !user.email
            ? counts
            : `${user.email} · ${counts}`;
        const role = user.role === "user" ? null : roleLabels[user.role];
        return (
          <LinkRow
            key={user.user_id}
            testID={`admin-user-${user.user_id}`}
            title={title}
            caption={caption}
            label={[title, role, caption].filter(Boolean).join(", ")}
            href={{
              pathname: "/admin/user/[id]",
              params: { id: user.user_id },
            }}
            badge={
              role ? (
                <Badge
                  label={user.role === "superadmin" ? "Superadmin" : "Admin"}
                  tone={user.role === "superadmin" ? "amber" : "blue"}
                />
              ) : null
            }
          />
        );
      })}
      {users.data && !users.data.length ? (
        <Empty>Nadie coincide con la búsqueda.</Empty>
      ) : null}
      {users.data?.length === USERS_PAGE ? (
        <Label muted size={12}>
          Se muestran las primeras {USERS_PAGE} cuentas. Busca para encontrar
          otra.
        </Label>
      ) : null}
    </>
  );
}
