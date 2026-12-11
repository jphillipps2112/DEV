"use client";

/**
 * For a part made from other manufactured parts: run everything on one job, or a main job plus
 * a sub-job for each made part (so each one gets its own cost).
 */
export function AssemblyChoice({ name, defaultValue = "ONE_JOB" }: { name: string; defaultValue?: "ONE_JOB" | "SUB_JOBS" }) {
  return (
    <fieldset className="space-y-1 text-sm">
      <legend className="font-medium">This part is an assembly</legend>
      <label className="flex items-start gap-2">
        <input type="radio" name={name} value="ONE_JOB" defaultChecked={defaultValue === "ONE_JOB"} className="mt-1" />
        <span>One job for everything <span className="text-steel">(all labor and material on this job)</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="radio" name={name} value="SUB_JOBS" defaultChecked={defaultValue === "SUB_JOBS"} className="mt-1" />
        <span>Main job + sub-jobs <span className="text-steel">(a job for each made part, e.g. J-1001-01, for its own cost)</span></span>
      </label>
    </fieldset>
  );
}
