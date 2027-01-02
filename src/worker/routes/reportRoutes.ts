import { Hono } from "hono";
import { getDb } from "../../db";
import { EnvBindings, requireAuth } from "../middleware/auth";
import { requirePermission } from "../middleware/permission";
import { MonthlyOperationsReportQuerySchema } from "../../shared/validators";
import { MonthlyOperationsReportService } from "../services/monthlyOperationsReportService";
import { MonthlyOperationsPdfService } from "../services/monthlyOperationsPdfService";
import { ScopeService } from "../services/scopeService";
import { OutletRepository } from "../repositories/outletRepository";
import { loadReportFinance } from "../services/reportFinanceService";
import { PERMISSIONS } from "../../shared/constants";

export const reportRoutes = new Hono<{ Bindings: EnvBindings }>();

reportRoutes.use("*", requireAuth);

async function extractReportParams(c: any, outletRepo: OutletRepository) {
  let rawOutletId = c.req.param("outletId") || c.req.query("outletId");
  let month = c.req.query("month");
  const year = c.req.query("year");
  let cutoffMode = c.req.query("cutoffMode") || c.req.query("period");
  const cutoffDate = c.req.query("cutoffDate") || c.req.query("date");

  // Normalize month if year and month are supplied separately
  if (year && month && !month.includes("-")) {
    const mNum = parseInt(month, 10);
    if (!isNaN(mNum) && mNum >= 1 && mNum <= 12) {
      month = `${year}-${String(mNum).padStart(2, "0")}`;
    }
  } else if (month && !month.includes("-") && /^\d{1,2}$/.test(month)) {
    const currentYear = year || new Date().getFullYear().toString();
    const mNum = parseInt(month, 10);
    if (!isNaN(mNum) && mNum >= 1 && mNum <= 12) {
      month = `${currentYear}-${String(mNum).padStart(2, "0")}`;
    }
  }

  // Normalize cutoffMode / period
  if (cutoffMode === "complete-month") cutoffMode = "MONTH_END";
  if (cutoffMode === "selected-date") cutoffMode = "SELECTED_DATE";
  if (cutoffMode === "latest-data") cutoffMode = "LATEST_DATA";
  if (!cutoffMode) cutoffMode = "MONTH_END";

  // Resolve outlet ID or roCode if needed
  if (rawOutletId) {
    const outletObj = await outletRepo.findByIdOrCode(rawOutletId);
    if (outletObj) {
      rawOutletId = outletObj.id;
    }
  }

  return {
    outletId: rawOutletId,
    month,
    cutoffMode,
    cutoffDate,
  };
}

const handleMonthlyOperations = async (c: any) => {
  const db = getDb(c.env.DB);
  const userCtx = c.var.user;
  const outletRepo = new OutletRepository(db);

  const rawParams = await extractReportParams(c, outletRepo);

  const parseResult = MonthlyOperationsReportQuerySchema.safeParse(rawParams);
  if (!parseResult.success) {
    return c.json(
      {
        success: false,
        data: null,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid report parameters.",
          details: parseResult.error.format(),
        },
      },
      400
    );
  }

  if (!(await ScopeService.canAccessOutlet(userCtx, parseResult.data.outletId, outletRepo))) {
    return c.json(
      {
        success: false,
        data: null,
        error: { code: "FORBIDDEN", message: "You do not have access to this outlet" },
      },
      403
    );
  }

  try {
    const report = await MonthlyOperationsReportService.generateReport(
      db,
      parseResult.data.outletId,
      parseResult.data.month,
      parseResult.data.cutoffMode,
      parseResult.data.cutoffDate,
      userCtx.roles.includes("ADMIN") || userCtx.permissions.includes(PERMISSIONS.FINANCIAL_RECONCILIATION_READ)
    );

    return c.json({
      success: true,
      data: report,
      error: null,
    });
  } catch (err: any) {
    return c.json(
      {
        success: false,
        data: null,
        error: {
          code: "OPERATION_FAILED",
          message: err.message || "Failed to generate monthly operations report",
        },
      },
      400
    );
  }
};

const handleMonthlyOperationsPdf = async (c: any) => {
  const db = getDb(c.env.DB);
  const userCtx = c.var.user;
  const outletRepo = new OutletRepository(db);

  const rawParams = await extractReportParams(c, outletRepo);

  const parseResult = MonthlyOperationsReportQuerySchema.safeParse(rawParams);
  if (!parseResult.success) {
    return c.json(
      {
        success: false,
        data: null,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid report parameters.",
          details: parseResult.error.format(),
        },
      },
      400
    );
  }

  if (!(await ScopeService.canAccessOutlet(userCtx, parseResult.data.outletId, outletRepo))) {
    return c.json(
      {
        success: false,
        data: null,
        error: { code: "FORBIDDEN", message: "You do not have access to this outlet" },
      },
      403
    );
  }

  try {
    const report = await MonthlyOperationsReportService.generateReport(
      db,
      parseResult.data.outletId,
      parseResult.data.month,
      parseResult.data.cutoffMode,
      parseResult.data.cutoffDate,
      userCtx.roles.includes("ADMIN") || userCtx.permissions.includes(PERMISSIONS.FINANCIAL_RECONCILIATION_READ)
    );

    const pdfBytes = await MonthlyOperationsPdfService.generatePdf(report);

    return new Response(pdfBytes.buffer as ArrayBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="monthly-operations-${parseResult.data.outletId}-${parseResult.data.month}.pdf"`,
      },
    });
  } catch (err: any) {
    return c.json(
      {
        success: false,
        data: null,
        error: {
          code: "OPERATION_FAILED",
          message: err.message || "Failed to generate monthly operations report PDF",
        },
      },
      400
    );
  }
};

// GET /api/v1/reports/monthly-operations
reportRoutes.get(
  "/reports/monthly-operations",
  requirePermission(PERMISSIONS.REPORTS_READ),
  handleMonthlyOperations
);

// GET /api/v1/outlets/:outletId/reports/monthly-operations
reportRoutes.get(
  "/outlets/:outletId/reports/monthly-operations",
  requirePermission(PERMISSIONS.REPORTS_READ),
  handleMonthlyOperations
);
reportRoutes.get(
  "/:outletId/reports/monthly-operations",
  requirePermission(PERMISSIONS.REPORTS_READ),
  handleMonthlyOperations
);

// GET /api/v1/outlets/:outletId/reports/monthly-operations/pdf
reportRoutes.get(
  "/outlets/:outletId/reports/monthly-operations/pdf",
  requirePermission(PERMISSIONS.REPORTS_GENERATE),
  handleMonthlyOperationsPdf
);
reportRoutes.get(
  "/:outletId/reports/monthly-operations/pdf",
  requirePermission(PERMISSIONS.REPORTS_GENERATE),
  handleMonthlyOperationsPdf
);

// DSR finance uses one bounded outlet/date query, not one request per shift.
reportRoutes.get("/outlets/:outletId/reports/finance", requirePermission(PERMISSIONS.FINANCIAL_RECONCILIATION_READ) as any, async (c:any) => {
  const outletId=c.req.param("outletId"), from=c.req.query("from")||"", to=c.req.query("to")||"";
  const valid=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+"T00:00:00Z"))&&new Date(d+"T00:00:00Z").toISOString().slice(0,10)===d;
  if(!valid(from)||!valid(to)||from>to||Date.parse(to)-Date.parse(from)>91*86400000)
    return c.json({success:false,data:null,error:{code:"VALIDATION_ERROR",message:"Select a valid range of up to 92 business dates."}},400);
  const db=getDb(c.env.DB);
  const repo=new OutletRepository(db);
  if(!await repo.findById(outletId)||!await ScopeService.canAccessOutlet(c.var.user,outletId,repo))
    return c.json({success:false,data:null,error:{code:"FORBIDDEN",message:"No authority over this outlet."}},403);
  c.header("Cache-Control","private, no-store");
  try {return c.json({success:true,data:await loadReportFinance(db,outletId,from,to),error:null});}
  catch {return c.json({success:false,data:null,error:{code:"FINANCE_UNAVAILABLE",message:"Saved finance report unavailable. Refresh and try again."}},503);}
});
