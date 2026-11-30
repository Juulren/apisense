import { AdminScreen, Pending } from "../../components/AdminScreen";
import { Empty } from "../../components/AppScreen";
import { Badge, Button, Card, Label, Row } from "../../components/ui";
import { listBugReports, resolveBugReport, type BugReport } from "../../services/BugReports";
import { adminClient } from "../../state/adminClient";
import { useRemote } from "../../state/useRemote";
import { useTask } from "../../state/useTask";
import { dateLabel } from "../../state/selectors";

/** The faults people reported. Only the superadministrator gets them. */
export default function BugReports() {
  return (
    <AdminScreen title="Reportes de fallas">
      {(access) =>
        access.role === "superadmin" ? (
          <Reports />
        ) : (
          <Empty>Solo el superadministrador puede ver los reportes.</Empty>
        )
      }
    </AdminScreen>
  );
}

function Reports() {
  const reports = useRemote("bug-reports", () => listBugReports(adminClient()));
  const task = useTask();
  const mark = (report: BugReport) =>
    task.run(async () => {
      await resolveBugReport(adminClient(), report.id, report.resolved_at === null);
      reports.retry();
    });
  return (
    <>
      <Pending error={reports.error} waiting={!reports.data} retry={reports.retry} />
      {task.message ? (
        <Label accessibilityLiveRegion="polite">{task.message}</Label>
      ) : null}
      {reports.data?.map((report) => (
        <Card key={report.id} style={{ padding: 16, gap: 8 }}>
          <Row style={{ flexWrap: "wrap", rowGap: 6 }}>
            <Label bold style={{ flex: 1 }}>
              {report.display_name || report.email || "Cuenta sin nombre"}
            </Label>
            <Badge
              label={report.resolved_at ? "Atendido" : "Pendiente"}
              tone={report.resolved_at ? "neutral" : "amber"}
            />
          </Row>
          <Label muted size={12}>
            {[
              dateLabel(report.created_at),
              report.display_name ? report.email : null,
              report.app_version ? `versión ${report.app_version}` : null,
              report.device || null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Label>
          {/* Written by whoever reported it: shown as text only. */}
          <Label selectable>{report.message}</Label>
          <Button
            label={report.resolved_at ? "Volver a pendiente" : "Marcar como atendido"}
            variant="secondary"
            loading={task.busy}
            onPress={() => mark(report)}
          />
        </Card>
      ))}
      {reports.data && !reports.data.length ? <Empty>Aún no hay reportes.</Empty> : null}
    </>
  );
}
