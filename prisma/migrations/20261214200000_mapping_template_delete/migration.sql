-- =============================================================================
-- Settings › Šablony: managers delete a mapping template no import uses
-- (04-screens §11, QA-51).
--
-- statement_imports.mapping_template_id is ON DELETE SET NULL, so deleting a
-- used version would silently cut imports off the mapping they were read
-- with. The policy therefore allows only versions no import refers to; the
-- data layer checks the same and answers CONFLICT.
-- =============================================================================

GRANT DELETE ON public.mapping_templates TO kmen_user;

CREATE POLICY mapping_templates_delete ON public.mapping_templates FOR DELETE TO kmen_user
  USING (org_id = (SELECT app.current_org_id()) AND (SELECT app.is_manager())
         AND NOT EXISTS (SELECT 1 FROM public.statement_imports i WHERE i.mapping_template_id = mapping_templates.id));
