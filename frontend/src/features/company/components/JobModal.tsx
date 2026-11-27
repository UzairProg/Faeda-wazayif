import React, { useState, useEffect } from "react"
import { X, Loader2, Briefcase, ShieldCheck } from "lucide-react"
import { AiJobDescriptionAssistant } from "./AiJobDescriptionAssistant"
import { AiJobImprover } from "./AiJobImprover"
import type { CompanyJob, CreateJobPayload } from "../types/company.types"
import { ModalPortal } from "@/shared/components/ui/ModalPortal"

interface JobModalProps {
  isOpen: boolean
  onClose: () => void
  onSubmit: (payload: CreateJobPayload) => Promise<void>
  initialJob?: CompanyJob | null
  isLoading?: boolean
  isRtl?: boolean
}

export const JobModal: React.FC<JobModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialJob,
  isLoading = false,
  isRtl = true,
}) => {
  const [formData, setFormData] = useState<CreateJobPayload>({
    title: "",
    specialization: "تطوير البرمجيات والتقنية",
    jobType: "دوام كامل",
    town: "الرياض",
    workplace: "هجين",
    skillsYears: "2-4 سنوات",
    educationalQualification: "بكالوريوس",
    description: "",
    requiredSkills: "",
    languages: "العربية, الإنجليزية",
    salaryMin: undefined,
    salaryMax: undefined,
    status: "approved",
  })

  // AI-assisted drafting: the employer must review and approve AI text before saving.
  const [aiUsed, setAiUsed] = useState(false)
  const [aiApproved, setAiApproved] = useState(false)
  const [aiStatusNote, setAiStatusNote] = useState(false)

  useEffect(() => {
    setAiUsed(false)
    setAiApproved(false)
    setAiStatusNote(false)
  }, [initialJob, isOpen])

  useEffect(() => {
    if (initialJob) {
      setFormData({
        title: initialJob.title || "",
        specialization: initialJob.specialization || "تطوير البرمجيات والتقنية",
        jobType: initialJob.jobType || "دوام كامل",
        town: initialJob.town || "الرياض",
        workplace: initialJob.workplace || "هجين",
        skillsYears: initialJob.skillsYears || "2-4 سنوات",
        educationalQualification: initialJob.educationalQualification || "بكالوريوس",
        description: initialJob.description || "",
        requiredSkills: initialJob.requiredSkills ? initialJob.requiredSkills.join(", ") : "",
        languages: initialJob.languages ? initialJob.languages.join(", ") : "العربية, الإنجليزية",
        salaryMin: initialJob.salary.min || undefined,
        salaryMax: initialJob.salary.max || undefined,
        status: initialJob.status || "approved",
      })
    } else {
      setFormData({
        title: "",
        specialization: "تطوير البرمجيات والتقنية",
        jobType: "دوام كامل",
        town: "الرياض",
        workplace: "هجين",
        skillsYears: "2-4 سنوات",
        educationalQualification: "بكالوريوس",
        description: "",
        requiredSkills: "",
        languages: "العربية, الإنجليزية",
        salaryMin: undefined,
        salaryMax: undefined,
        status: "approved",
      })
    }
  }, [initialJob, isOpen])

  if (!isOpen) return null

  const applyAiDescription = (text: string) => {
    setAiUsed(true)
    setAiApproved(false) // every new AI version needs a fresh approval
    setFormData((prev) => {
      // A new vacancy drafted with AI is never published by default.
      if (!initialJob && prev.status === "approved") {
        setAiStatusNote(true)
        return { ...prev, description: text, status: "draft" }
      }
      return { ...prev, description: text }
    })
  }

  const needsApproval = aiUsed && !aiApproved

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (needsApproval) return // the employer must approve AI-generated text first
    await onSubmit(formData)
  }

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 animate-in fade-in" dir={isRtl ? "rtl" : "ltr"}>
        {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/80 backdrop-blur-sm transition-opacity"
        onClick={onClose}
      />

      {/* Dialog */}
      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl border border-slate-800 bg-[#090e1a] p-6 shadow-2xl z-10">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
              <Briefcase className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                {initialJob
                  ? isRtl
                    ? "تعديل الفرصة الوظيفية"
                    : "Edit Opportunity"
                  : isRtl
                  ? "نشر فرصة وظيفية جديدة"
                  : "Post New Opportunity"}
              </h2>
              <p className="text-xs text-slate-400">
                {isRtl
                  ? "قم بتحديد المتطلبات بدقة لاستقطاب أفضل الكفاءات والفرق المتخصصة"
                  : "Specify requirements accurately to attract top talent and squads"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {/* Job Title */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {isRtl ? "مسمى الوظيفة / الفرصة *" : "Job Title *"}
            </label>
            <input
              type="text"
              required
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              placeholder={isRtl ? "مثال: مهندس سحابي أول (Senior DevOps Engineer)" : "e.g. Senior Cloud DevOps Engineer"}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {/* Grid: Specialization & Job Type */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {isRtl ? "التخصص المهني" : "Specialization"}
              </label>
              <select
                value={formData.specialization}
                onChange={(e) => setFormData({ ...formData, specialization: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs focus:border-emerald-500 focus:outline-none"
              >
                <option value="تطوير البرمجيات والتقنية">تطوير البرمجيات والتقنية</option>
                <option value="الذكاء الاصطناعي وعلم البيانات">الذكاء الاصطناعي وعلم البيانات</option>
                <option value="الأمن السيبراني والشبكات">الأمن السيبراني والشبكات</option>
                <option value="إدارة المشاريع والمنتجات">إدارة المشاريع والمنتجات</option>
                <option value="تصميم واجهات وتجربة المستخدم">تصميم واجهات وتجربة المستخدم</option>
                <option value="التسويق الرقمي والمبيعات">التسويق الرقمي والمبيعات</option>
                <option value="المالية والمحاسبة">المالية والمحاسبة</option>
                <option value="الموارد البشرية والإدارة">الموارد البشرية والإدارة</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {isRtl ? "نوع العمل" : "Employment Type"}
              </label>
              <select
                value={formData.jobType}
                onChange={(e) => setFormData({ ...formData, jobType: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs focus:border-emerald-500 focus:outline-none"
              >
                <option value="دوام كامل">دوام كامل (Full-time)</option>
                <option value="دوام جزئي">دوام جزئي (Part-time)</option>
                <option value="عقد محدد المدة">عقد محدد المدة (Contract)</option>
                <option value="عمل حر / مشروع">عمل حر / مشروع (Freelance)</option>
                <option value="تدريب تعاوني">تدريب تعاوني (Internship)</option>
              </select>
            </div>
          </div>

          {/* Grid: Workplace & Town */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {isRtl ? "نمط بيئة العمل" : "Workplace Style"}
              </label>
              <select
                value={formData.workplace}
                onChange={(e) => setFormData({ ...formData, workplace: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs focus:border-emerald-500 focus:outline-none"
              >
                <option value="هجين">هجين (Hybrid)</option>
                <option value="عن بعد">عن بعد (Remote)</option>
                <option value="حضوري">حضوري بالكامل (On-site)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {isRtl ? "المدينة / المنطقة" : "City / Location"}
              </label>
              <input
                type="text"
                value={formData.town}
                onChange={(e) => setFormData({ ...formData, town: e.target.value })}
                placeholder={isRtl ? "الرياض، جدة، الدمام..." : "Riyadh, Jeddah..."}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Grid: Experience & Qualification */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {isRtl ? "سنوات الخبرة المطلوبة" : "Years of Experience"}
              </label>
              {/* Free text with suggestions, so employers can enter e.g. "2 years". */}
              <input
                type="text"
                list="job-experience-options"
                value={formData.skillsYears}
                maxLength={120}
                onChange={(e) => setFormData({ ...formData, skillsYears: e.target.value })}
                placeholder={isRtl ? "مثال: سنتان، 1-3 سنوات" : "e.g. 2 years, 1-3 years"}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              <datalist id="job-experience-options">
                <option value="حديث تخرج">Fresh Graduate</option>
                <option value="1-3 سنوات">Junior</option>
                <option value="3-5 سنوات">Mid-Level</option>
                <option value="5-8 سنوات">Senior</option>
                <option value="أكثر من 8 سنوات">Expert / Lead</option>
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {isRtl ? "المؤهل التعليمي" : "Educational Qualification"}
              </label>
              <select
                value={formData.educationalQualification}
                onChange={(e) =>
                  setFormData({ ...formData, educationalQualification: e.target.value })
                }
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs focus:border-emerald-500 focus:outline-none"
              >
                <option value="بكالوريوس">بكالوريوس (Bachelor's)</option>
                <option value="ماجستير">ماجستير (Master's)</option>
                <option value="دكتوراه">دكتوراه (PhD)</option>
                <option value="دبلوم">دبلوم (Diploma)</option>
                <option value="غير محدد">المهارة هي المعيار الأساسي (Skill-based)</option>
              </select>
            </div>
          </div>

          {/* AI Job Description Generator (draft text only; never saves or publishes) */}
          <AiJobDescriptionAssistant
            isRtl={isRtl}
            currentDescription={formData.description}
            onApply={applyAiDescription}
            inputs={{
              title: formData.title,
              location: formData.town,
              experience: formData.skillsYears,
              skills: formData.requiredSkills,
              employmentType: formData.jobType,
              workplace: formData.workplace,
              education: formData.educationalQualification,
              specialization: formData.specialization,
              salaryMin: formData.salaryMin ?? null,
              salaryMax: formData.salaryMax ?? null,
            }}
          />

          {/* Description */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {isRtl ? "الوصف الوظيفي والمسؤوليات *" : "Job Description & Responsibilities *"}
            </label>
            <textarea
              required
              dir="auto"
              rows={aiUsed ? 14 : 4}
              value={formData.description}
              onChange={(e) => {
                setFormData({ ...formData, description: e.target.value })
                if (aiUsed) setAiApproved(false) // edits after approval need re-approval
              }}
              placeholder={
                isRtl
                  ? "اكتب تفاصيل الفرصة، المهام الرئيسية، بيئة العمل، وأي اشتراطات خاصة..."
                  : "Describe key responsibilities, requirements, and benefits..."
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {/* Improve with AI: shows original vs suggestion; never overwrites without Accept */}
          <AiJobImprover
            isRtl={isRtl}
            currentDescription={formData.description}
            inputs={{
              title: formData.title,
              location: formData.town,
              experience: formData.skillsYears,
              skills: formData.requiredSkills,
              employmentType: formData.jobType,
              workplace: formData.workplace,
              education: formData.educationalQualification,
              specialization: formData.specialization,
              salaryMin: formData.salaryMin ?? null,
              salaryMax: formData.salaryMax ?? null,
            }}
            onAccept={(text) => {
              // The employer explicitly accepted this text; it is NOT saved until they save the form.
              setFormData((prev) => ({ ...prev, description: text }))
              setAiApproved(false)
              setAiUsed(false)
            }}
          />

          {/* Required Skills (Comma-separated) */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {isRtl ? "المهارات والتقنيات المطلوبة (مفصولة بفاصلة)" : "Required Skills (comma separated)"}
            </label>
            <input
              type="text"
              value={formData.requiredSkills as string}
              onChange={(e) => setFormData({ ...formData, requiredSkills: e.target.value })}
              placeholder={isRtl ? "مثال: Kubernetes, AWS, Terraform, Docker, Python" : "e.g. React, Node.js, TypeScript"}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {/* Grid: Salary Min & Max */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {isRtl ? "الحد الأدنى للراتب (ريال شهرياً - اختياري)" : "Min Monthly Salary (SAR - Optional)"}
              </label>
              <input
                type="number"
                min={0}
                value={formData.salaryMin || ""}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    salaryMin: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
                placeholder="15000"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                {isRtl ? "الحد الأعلى للراتب (ريال شهرياً - اختياري)" : "Max Monthly Salary (SAR - Optional)"}
              </label>
              <input
                type="number"
                min={0}
                value={formData.salaryMax || ""}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    salaryMax: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
                placeholder="25000"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Status */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              {isRtl ? "حالة النشر" : "Publishing Status"}
            </label>
            <select
              value={formData.status}
              onChange={(e) => setFormData({ ...formData, status: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-800 bg-slate-900/80 text-white text-xs focus:border-emerald-500 focus:outline-none"
            >
              <option value="approved">{isRtl ? "منشورة ومتاحة للتقديم فوراً" : "Published & Active"}</option>
              <option value="draft">{isRtl ? "حفظ كمسودة غير منشورة" : "Draft (Unpublished)"}</option>
              <option value="closed">{isRtl ? "إغلاق التقديم" : "Closed"}</option>
            </select>
          </div>

          {aiStatusNote && formData.status === "draft" && (
            <p className="text-[11px] text-violet-200">
              {isRtl
                ? "تم ضبط الحالة على مسودة لأن الوصف أُنشئ بالذكاء الاصطناعي. غيّرها إلى منشورة فقط عندما تكون جاهزاً."
                : "Status was set to Draft because the description was AI-generated. Change it to Published only when you are ready."}
            </p>
          )}

          {/* Employer approval of AI-generated text (required before saving or publishing) */}
          {aiUsed && (
            <label className="flex items-start gap-2.5 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={aiApproved}
                onChange={(e) => setAiApproved(e.target.checked)}
                className="mt-0.5 accent-violet-500"
                data-testid="ai-jd-approval"
              />
              <span className="text-[11px] text-slate-200 leading-relaxed">
                <ShieldCheck className="inline w-3.5 h-3.5 me-1 text-violet-300" />
                {isRtl
                  ? "راجعتُ الوصف الوظيفي المُنشأ بالذكاء الاصطناعي وعدّلته عند الحاجة، وأوافق على حفظه."
                  : "I have reviewed the AI-generated job description, edited it where needed, and approve saving it."}
              </span>
            </label>
          )}

          {/* Actions */}
          <div className="mt-6 flex items-center justify-end gap-3 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              {isRtl ? "إلغاء" : "Cancel"}
            </button>

            <button
              type="submit"
              disabled={isLoading || needsApproval}
              title={needsApproval ? (isRtl ? "يرجى الموافقة على الوصف المُنشأ أولاً" : "Approve the AI-generated description first") : undefined}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold shadow-lg shadow-emerald-950/40 transition-all disabled:opacity-50"
            >
              {isLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {initialJob
                  ? isRtl
                    ? "حفظ التعديلات"
                    : "Save Changes"
                  : formData.status === "approved"
                  ? isRtl
                    ? "نشر الوظيفة الآن"
                    : "Publish Job"
                  : isRtl
                  ? "حفظ الوظيفة"
                  : "Save Job"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  )
}
