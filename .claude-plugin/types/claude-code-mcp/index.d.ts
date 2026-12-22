// The inputs of the MCP tools the session had connected when this mod
// was last saved, from each server's tools/list inputSchema.
// Merges into the engine's ToolCallInput (types/ McpToolInputs) so
// `e.tool === "mcp__<server>__<tool>"` narrows to the tool's arguments.
// Written again at a save of the mod with a server connected.
export {}
declare module 'claude-code' {
  interface McpToolInputs {
    /** Bind this session to an ADT destination for Read, Grep, Edit, LSP, search and run on abap: paths. Takes a destination ID or a system ID (A4H). Only with one the user named (or confirmed); never pick one yourself. Switching drops what was shown from the old destination. */
    mcp__abap__destination: {
      /** Destination ID (DEV_000_USER_EN) or system ID (DEV) the user named */
      destination: string
    }
    /** Run an ABAP class that implements IF_OO_ADT_CLASSRUN (like ADT F9) and return its console output, only when the user asks. Takes the class main file URI (*.clas.abap). SAP runs the ACTIVE version: saved edits must be activated first. Side effects are possible; never retry a failed run automatically. */
    mcp__abap__run: {
      /** Canonical URI of the class main file (*.clas.abap) */
      uri: string
    }
    /** Find ABAP repository objects by name in this session's destination, with * wildcards (e.g. ZCL_SALES*); up to 50 results (maximumResults, default 20). Then Read abap:<NAME>.<TYPE>. Searches object names, not text inside source (Grep an object for that). */
    mcp__abap__search: {
      /** Object name pattern with * wildcards */
      pattern: string
      maximumResults?: number
      /** e.g. ["CLAS", "INTF"] */
      objectTypes?: string[]
      packages?: string[]
    }
    /** Set the transport request this session's Edit and Write saves record in: transport=<number> the user chose from the requests a Write refusal listed (or named themselves), transport="" to clear it. Or create a new request when the user asks for one: description (at most 60 characters) and path, the abap:<PACKAGE>/<name>.<type>.abap the Write will create; the new request is then set. Never pick or create a request on your own. */
    mcp__abap__transport: {
      /** A request number the user chose (A4HK900123), or "" to clear it */
      transport?: string
      /** Short description of a new request (creates one) */
      description?: string
      /** The abap:<PACKAGE>/<name>.<type>.abap the new request is for */
      path?: string
    }
    /** Checks the status of an AI fix job started by abap_atc_ai_start_fix. Returns the result once the job is complete. If status is 'running', call again later. */
    "mcp__adt-dev__abap_atc_ai_get_fix_result": {
      /** The worklist ID that was passed to abap_atc_ai_start_fix when starting the fix job. */
      worklistId: string
      /** The ABAP destination. */
      destination: string
    }
    /** Starts applying AI fixes for every eligible finding in an ATC worklist result. For each finding the Joule AI fix agent is invoked to propose a code fix. The fixes are applied in the background. Use abap_atc_ai_get_fix_result to check the status and retrieve the result. */
    "mcp__adt-dev__abap_atc_ai_start_fix": {
      worklistId: string
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** The transport request ID (not a task number). If provided, the changes will be assigned to this transport request. If a transport is necessary for the changes and there is none, the fix execution will fail. */
      transportId?: string
      /** Whether to activate the changed objects after applying the fixes. Defaults to false. */
      activateAfterFix?: boolean
      /** If true, fixes are always applied as-is, even if they produce syntax errors or have a low confidence score. By default (false), low-confidence fixes and fixes that introduce syntax errors are inserted as commented-out suggestions instead of replacing the original code. */
      applyEvenIfSyntaxErrors?: boolean
      /** List of confidence score values (e.g. "high", "medium", "low") for which fixes are applied directly. Fixes with scores not in this list are inserted as commented-out suggestions instead. Defaults to ["high"] when empty or not provided. */
      confScoresToApply?: string[]
    }
    /** Tool to find all ATC exemption approvers. */
    "mcp__adt-dev__abap_atc_exemption_list_approvers": {
      /** Cursor for pagination. */
      cursor?: string
      /** Filter string for narrowing down results. For example b, for all approvers starting with b. */
      filter?: string
      /** ATC finding marker ID. Usually this is the quickfixinfo in the finding. */
      markerId?: string
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
    }
    /** Tool to create an ATC exemption request based on an ATC finding. */
    "mcp__adt-dev__abap_atc_exemption_request": {
      /** Username of the approver. Please request an approver first before executing the exemption request. */
      approver?: string
      /** Classification of the reason: FPOS for false positive and OTHR for other reasons. Before executing the exemption request, ask which value should be used. */
      reason?: string
      /** The reason for the exemption as explaining text. Before executing the exemption request, ask for the exemption reason. */
      justification?: string
      /** ATC finding marker ID. Usually this is the quickfixinfo in the finding. */
      markerId?: string
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
    }
    /** Executes the deterministic quick fixes for specific objects. Usually for the execution of quickfixes a transport is necessary, so the user has to set a transportId. But in some cases this is not the case. Please clarify this first, before starting this execution. After the execution, the affected objects are inactive and must be activated manually. Recommend to either open the affected objects or activate them. */
    "mcp__adt-dev__abap_atc_quickfixes_apply": {
      worklistId: string
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Add comments about the specific executed quickfix in the source code. By default set this value to false. */
      useComments?: boolean
      /** Add information about the author who executed the quickfix in the source code comments. By default set this value to false. */
      useAuthor?: boolean
      /** The transport request ID (not a task number). If provided, the changes will be assigned to this transport request. The quickfixes can't create a transport, so if a transport is necessary for the changes and there is none, the quickfix execution will fail. */
      transportId?: string
      /** Whether to activate the changed objects after applying the quickfixes. Defaults to false. */
      activateAfterFix?: boolean
    }
    /** Gets the result of an ABAP Test Cockpit (ATC) run by its corresponding worklistId. Returns the number of checked objects and the total number of findings, summed up by their priority. The run might not be finished yet. If that is the case, check again later or keep polling the result. */
    "mcp__adt-dev__abap_atc_run_get_result": {
      worklistId: string
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Opaque cursor for pagination. Should be passed as received from nextCursor in the previous response. Represents the offset as a string. */
      cursor?: string
    }
    /** Starts an ABAP Test Cockpit (ATC) run for specific objects in the system. Returns the corresponding worklistId. A Check Variant can be specified. Make sure that no syntax errors are present as they will prevent the ATC to run. */
    "mcp__adt-dev__abap_atc_run_start": {
      /** List of ABAP objects to check with ATC. */
      objects: Array<{
        /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
        uri: string
      } | {
        /** ABAP object name (e.g. CL_MY_CLASS). */
        objectName: string
        /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
        objectType?: string
      } | {
        /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
        affFileName: string
      }>
      /** Check Variant to start the ATC check run with. Uses default variant of the system if not specified. */
      checkVariant?: string
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
    }
    /** Fetches OData service information (URL, entity sets, navigations) for a user-selected service. MUST only be called after user explicitly selects a specific service version from abap_business_service_list output.USE WHEN: After ABAP generator creates service binding, or before Fiori app generation to get required service information. */
    "mcp__adt-dev__abap_business_service_get_info": {
      /** Name of the service binding to fetch OData service information for. */
      serviceBindingName: string
      /** Name of the OData service. */
      serviceName: string
      /** Service definition identifier for the OData service. */
      serviceDefinition: string
      /** Version number of the OData service. */
      serviceVersion: string
      /** URI for fetching OData service metadata */
      odataInfoUri: string
      /** OData version of the service (e.g., V2, V4). */
      odataVersion: "V2" | "V4"
      /** ABAP system destination ID (e.g., ABC_000_USER_EN). Must match an active connection from abap_destination_list tool. */
      destination: string
      /** Indicates whether the service binding is published. (V4 only, ignored for V2.) */
      isPublished?: boolean
    }
    /** Retrieves OData services from a service binding (metadata, links, versions). For Odata V4 versions, check isPublished field - if false, STOP and MUST tell user to publish the service binding. If true, present services to user and wait for their selection before calling abap_business_service_get_info.USE WHEN: After ABAP generator creates service binding, or before Fiori app generation to get required service information. */
    "mcp__adt-dev__abap_business_service_list": {
      /** Name of the service binding to fetch OData service information for. */
      serviceBindingName: string
      /** ABAP system destination ID (e.g., ABC_000_USER_EN). Must match an active connection from abap_destination_list tool. */
      destination: string
    }
    /** Get list of logged-on ABAP system destinations */
    "mcp__adt-dev__abap_destination_list": {}
    /** Retrieves the metadata schema of ABAP feeds. ABAP feeds are message channels for loading feed-messages (via abap_feed_query). The most common feeds are ABAP Runtime Errors (dumps), SAP Gateway Error Log, ABAP System Messages, and ABAP Contract Check Violations, though available feeds vary by system. For each feed, this tool returns the feed ID and feed name. If detailed is set to true, it also returns the available filter attributes (fields), their data types, and the supported FQL (Feed Query Language) operators. To save resources, it is recommended to first retrieve the available feeds without details, and only then retrieve the details for the selected feed ID only. These details matter because different feeds require different attribute names (e.g., user versus username). After using this tool, use abap_feed_query, exactly following its input schema, especially for the syntax of its fqlExpression parameter. */
    "mcp__adt-dev__abap_feed_get_schema": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** The feed ID to retrieve the schema for. If omitted, schemas for all available feeds are returned. */
      feedId?: string
      /** Whether to include detailed schema information, esp. available attributes and operators. */
      detailed?: boolean
    }
    /** Queries an ABAP feed with an optional FQL (Feed Query Language) filter expression. IMPORTANT: Before using this tool, call the abap_feed_get_schema tool to discover available feeds, their filterable fields, data types, and supported operators. If the ABAP feed is then queried with a filter, the fqlExpression parameter must use the FQL syntax specified in the input schema description. The returned entries include title, dateTime, authors, summary (HTML), content, and a URI that can be used in ABAP Development Tools for Eclipse to open the entry. Do not display raw HTML to the user; extract and summarize the relevant information instead. */
    "mcp__adt-dev__abap_feed_query": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** The feed ID to query. Use the abap_feed_get_schema tool to discover available feeds. */
      feedId: string
      /** A Feed Query Language (FQL) filter expression with the following syntax rules: 1. logical operators are and(...) and or(...), which wrap comma-separated conditions. 2. The entire FQL filter expression must also be wrapped in one of these operators. 3. Relational operators are e.g. equals( field, "value" ), greaterOrEquals( field, "value" ), between( field, "minValue", "maxValue" ). Use the abap_feed_get_schema tool to discover available fields and operators for the feed. 4. All values must enclosed in double quotation marks, escaping with \ if needed. Do not URL-encode the values. 5. If timestamps are supplied, they must include time offsets, avoiding the character 'Z'. If fqlExpression is omitted, no filter is applied. */
      fqlExpression?: string
      /** Maximum number of entries to retrieve. Defaults to 50 if not specified. */
      maxNumber?: number
    }
    /** Activates ABAP objects. Save files before activating. */
    "mcp__adt-dev__abap_object_activate": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Array of ABAP objects to operate on. Per object, provide exactly one of: 'uri', 'objectName' (plus optional 'objectType'), or 'affFileName'. Flavors may be mixed within the array. */
      objectIdentifiers: Array<{
        /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
        uri: string
      } | {
        /** ABAP object name (e.g. CL_MY_CLASS). */
        objectName: string
        /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
        objectType?: string
      } | {
        /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
        affFileName: string
      }>
    }
    /** Checks ABAP objects for errors without activating them. Save files before checking. */
    "mcp__adt-dev__abap_object_check": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Array of ABAP objects to operate on. Per object, provide exactly one of: 'uri', 'objectName' (plus optional 'objectType'), or 'affFileName'. Flavors may be mixed within the array. */
      objectIdentifiers: Array<{
        /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
        uri: string
      } | {
        /** ABAP object name (e.g. CL_MY_CLASS). */
        objectName: string
        /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
        objectType?: string
      } | {
        /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
        affFileName: string
      }>
    }
    /** Executes the creation of the specific ABAP object. TYPICAL WORKFLOW: abap_repository_list_creatable_types -> abap_object_get_creatable_type_detail -> abap_object_validate_creation -> abap_object_create. CRITICAL: If transport is required then run the ABAP transport tools, especially when the previous validation call mentions that transport is required for the package. Skip transport for $TMP objects. */
    "mcp__adt-dev__abap_object_create": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** The type/category of the object being created */
      objectType: string
      /** The content of the object to create. This should not have the source content of object. */
      objectContent: string
      /** The transport request number for the creation. REQUIRED: The transport request number to use for the generated objects. You MUST call abap_transport-get tool and ask the user for this before calling the tool. Use empty string for local objects, or provide transport number like A4HK900123. */
      transportRequestNumber: string
    }
    /** Performs exact string replacements in ABAP repository objects on the backend system. Usage: - For properties files the tool accepts AFF JSON or XML (the exact format returned by abap_object_read_file). Match against the AFF JSON content exactly as returned by abap_object_read_file. To read AFF JSON schema, corresponding to particular object, use tool abap_object_get_aff_specification. - Do NOT activate object after editing, unless EXPLICITLY asked to. - This is an Edit tool, not a Create tool. It cannot create new ABAP objects. For creation, look for another tool. - To insert new content into an empty file, `oldString` must be an empty string and `newString` must not be an empty string. - Only use emojis if the user explicitly requests it. Avoid adding emojis to files unless asked. - The edit will FAIL if `oldString` is not unique in the file. Either provide a larger string with more surrounding context to make it unique or use `replaceAll` to change every instance of `oldString`. - Use `replaceAll` for replacing and renaming strings across the file. This parameter is useful if you want to rename a variable for instance. - This tool reads the complete INACTIVE source. For whole-file replacement, never use a truncated abap_object_read_file page as `oldString`; read all pages first, or unread source remains. */
    "mcp__adt-dev__abap_object_edit_file": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Identifies the ABAP object to operate on. May be a URI, an AFF file name, or a 'Name + Type' tuple. Provide exactly one of: 'uri', 'objectName' (plus optional 'objectType'), or 'affFileName'. */
      objectIdentifier: {
        /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
        uri: string
      } | {
        /** ABAP object name (e.g. CL_MY_CLASS). */
        objectName: string
        /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
        objectType?: string
      } | {
        /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
        affFileName: string
      }
      /** The text to find and replace */
      oldString: string
      /** The replacement text (must differ from old string) */
      newString: string
      /** When true, replace all occurrences instead of just the first */
      replaceAll?: boolean
      /** Transport request number to be assigned if needed */
      transportNumber?: string
    }
    /** Retrieves the AFF specification for a given ABAP object. The result contains 'affJsonSchema': a JSON Schema (draft-07) string describing the structure of the JSON AFF file, 'affConfiguration': optional editor configuration, 'files': the list of AFF files belonging to the object, with a marker of the main file. Use this tool before editing JSON AFF files to ensure correct structure! NOTE: 'affJsonSchema' is the schema OF the AFF file content, not the output schema of this tool itself. If the 'affJsonSchema' is absent, there is no schema for the file */
    "mcp__adt-dev__abap_object_get_aff_specification": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Identifies the ABAP object to operate on. May be a URI, an AFF file name, or a 'Name + Type' tuple. Provide exactly one of: 'uri', 'objectName' (plus optional 'objectType'), or 'affFileName'. */
      objectIdentifier: {
        /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
        uri: string
      } | {
        /** ABAP object name (e.g. CL_MY_CLASS). */
        objectName: string
        /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
        objectType?: string
      } | {
        /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
        affFileName: string
      }
    }
    /** ALWAYS call abap_repository_list_creatable_types before calling this tool. Get the list of details required for creating a single ABAP object. Call this to decide what more details are required from user. CRITICAL: This MUST be run before validation and creation. */
    "mcp__adt-dev__abap_object_get_creatable_type_detail": {
      /** The name of the object to be created */
      name?: string
      /** A description of the object */
      description?: string
      /** The type/category of the object being created */
      objectType: string
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
    }
    /** Flat list of symbols (classes, methods, attributes, constants, types, events) declared in ONE include of an ABAP class or interface — a compact alternative to reading the whole source, e.g. for a large class or when locating a single member. Address the include by its ABAP File Format (AFF) file name (e.g. 'cl_foo.clas.abap', 'cl_foo.clas.testclasses.abap', '(namespace)zif_bar.intf.abap'); use abap_object_list_file_uris to discover file names. Each row carries `startLine`/`endLine` (1-based, inclusive — matching the editor gutter and abap_object_read_file's `offset`); feed `startLine` as that tool's `offset` to read just that slice. Optional `kinds` and `namePattern` filters the result — see the input schema. */
    "mcp__adt-dev__abap_object_get_document_symbols": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** ABAP File Format (AFF) file name of the form '<object_name>.<object_type>.<file_extension>' — exactly as returned by the abap_object_list_file_uris tool. The name selects both the object and the include: 'cl_foo.clas.abap' (class main source), '(namespace)cl_foo.clas.definitions.abap' (CCDEF), 'cl_foo.clas.implementations.abap' (CCIMP local classes), 'cl_foo.clas.macros.abap' (CCMAC), 'cl_foo.clas.testclasses.abap' (CCAU test classes), '(namespace)zif_bar.intf.abap' (interface source). Only class/interface sources are supported; the '.clas.json' properties file and other object types are not. Pass the name verbatim, no path and no scheme. */
      affName: string
      /** Version / lifecycle state: active, inactive, working_area. Default working_area, which reflects unsaved editor content, like abap_object_read_file. */
      version?: "ACTIVE" | "INACTIVE" | "WORKING_AREA"
      /** Optional allowlist of symbol kinds to include; only symbols whose kind matches survive the filter. Accepted values are declared by this schema's enum; unknown values are rejected as INVALID_PARAMS. When omitted, all kinds are returned. */
      kinds?: Array<"class" | "testclass" | "interface" | "method" | "testmethod" | "constructor" | "attribute" | "constant" | "type" | "event" | "macro">
      /** Optional case-insensitive regex applied to symbol names (Java regex syntax, e.g. 'ltcl_.*'). Only symbols whose name matches are returned. Applied after the kinds filter. */
      namePattern?: string
    }
    /** Resolves a list of ABAP object identifiers to the correct file URIs for the current runtime environment. Use this tool whenever you have a reference to an ABAP object but do not yet have a usable file URI to read, write, or otherwise operate on it. */
    "mcp__adt-dev__abap_object_get_file_uri": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      objectIdentifiers: Array<{
        /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
        uri: string
      } | {
        /** ABAP object name (e.g. CL_MY_CLASS). */
        objectName: string
        /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
        objectType?: string
      } | {
        /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
        affFileName: string
      }>
    }
    /** Lists the actions that can be executed on a specific ABAP object (e.g. publish a service binding). USE WHEN: the user asks what they can do with an ABAP object, or before calling abap_object_run_action to discover the supported actionId and its required input payload schema. WORKFLOW: abap_object_list_actions -> abap_object_run_action. */
    "mcp__adt-dev__abap_object_list_actions": {
      /** ABAP system destination ID (e.g., ABC_000_USER_EN). Must match an active connection from list-destinations tool. */
      destination: string
      /** ADT object type (e.g., SRVB/SVB for a service binding). */
      objectType: string
      /** Name of the ABAP object. */
      objectName: string
    }
    /** Lists the AFF files that make up a given ABAP object and marks the object's main file. Use this to enumerate an object's includes (e.g. local test classes, local definitions/implementations, macros) or to get its full file inventory. You do NOT need this before reading an object: to read the main source, call abap_object_read_file directly with the object name and type. Reach for this tool only when you need a specific non-main include or the complete file list. */
    "mcp__adt-dev__abap_object_list_file_uris": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Identifies the ABAP object to operate on. May be a URI, an AFF file name, or a 'Name + Type' tuple. Provide exactly one of: 'uri', 'objectName' (plus optional 'objectType'), or 'affFileName'. */
      objectIdentifier: {
        /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
        uri: string
      } | {
        /** ABAP object name (e.g. CL_MY_CLASS). */
        objectName: string
        /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
        objectType?: string
      } | {
        /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
        affFileName: string
      }
    }
    /** Reads the contents of an ABAP repository file. The returned content is the plain, verbatim file content. The response also reports the covered line range, the total line count of the file, whether the response was truncated by the 'limit', and (when truncated) the 'offset' value to use for the next call to continue reading. Responses are capped at approximately 1 MB of content; if the caller supplies 'offset' or 'limit' and the requested window still exceeds the cap the tool returns a RANGE_TOO_LARGE error instead of silently clipping. See the output schema for the exact format. */
    "mcp__adt-dev__abap_object_read_file": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Identifies the ABAP object to operate on. May be a URI, an AFF file name, or a 'Name + Type' tuple. Provide exactly one of: 'uri', 'objectName' (plus optional 'objectType'), or 'affFileName'. */
      objectIdentifier: {
        /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
        uri: string
      } | {
        /** ABAP object name (e.g. CL_MY_CLASS). */
        objectName: string
        /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
        objectType?: string
      } | {
        /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
        affFileName: string
      }
      /** Version / lifecycle state of the ABAP object to read. Accepted values (exact casing, matching the enum constant names): - ACTIVE: the activated version, visible to all users of the system. - INACTIVE: saved but not-yet-activated version of the file. Using this parameter will explicitly read the inactive version if it exists, even if it is not in user's working area. - WORKING_AREA: ABAP-specific lifecycle stage: when a user saves an object/file, it is added to their 'working area' meaning all other users still see active version unless they explicitly request INACTIVE version. Using this parameter will yield inactive version for own changes and active version for objects edited by other users. WORKING_AREA is the default. This is the behavior across all ADT tools. */
      version?: "ACTIVE" | "INACTIVE" | "WORKING_AREA"
      /** 1-based line number at which reading starts. */
      offset?: number
      /** Maximum number of lines to return. */
      limit?: number
    }
    /** Executes an action on an ABAP object (e.g. publish a service binding). USE WHEN: the user has chosen one of the actions returned by abap_object_list_actions and confirmed it. The actionId and the shape of payload must match the entry returned by abap_object_list_actions for the same objectType. WORKFLOW: abap_object_list_actions -> abap_object_run_action (Always run abap_object_list_actions first to understand the payload correctly for the object). Ask the user for mandatory and optional fields. */
    "mcp__adt-dev__abap_object_run_action": {
      /** ABAP system destination ID (e.g., ABC_000_USER_EN). Must match an active connection from list-destinations tool. */
      destination: string
      /** ADT object type (e.g., SRVB/SVB). */
      objectType: string
      /** Name of the ABAP object. */
      objectName: string
      /** Identifier returned by abap_object_list_actions for the same objectType. */
      actionId: string
      /** Action-specific input. Its structure must match the inputSchema returned by abap_object_list_actions for the chosen actionId. Pass an empty object if no payload is required. */
      payload?: {}
    }
    /** ALWAYS call abap_object_get_creatable_type_detail before calling this tool. Validate input details before create. Errors in this can be corrected by re-entering the details. */
    "mcp__adt-dev__abap_object_validate_creation": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** The type/category of the object being validated */
      objectType: string
      /** The content of the object to validate. This should not have the source content of object. */
      objectContent: string
    }
    /** Retrieves JSON schema for a RAP generator. CRITICAL: Prompt user for package name before calling. If generator has referenceObjectTypes, also prompt for referenced object name and type. CRITICAL NEXT STEP: After getting schema, call abap_transport_get_request with objectName=<packageName>, objectType='DEVC/K'(skip only if package is '$TMP'). */
    "mcp__adt-dev__abap_objects_generator_get_schema": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Generator ID from abap_objects_generator_list (e.g., 'x-ui-service', 'webapi-service') */
      generatorId: string
      /** Package name ('$TMP' for local, or 'Z_PACKAGE') */
      packageName: string
      /** Reference object type ('TABL', 'DDLS', 'BDEF', etc.) or empty */
      referencedObjectType: string
      /** Referenced object name or empty */
      referencedObjectName: string
    }
    /** Lists available ABAP RAP generators. Read 'description' field to understand what each generator creates. Common: 'x-ui-service' (full RAP + Fiori UI), 'webapi-service' (APIs only). USE WHEN: User requests creating applications, building apps, or developing business solutions (e.g., 'Create [X] management app', 'Build system for [domain]'). CRITICAL: Use generator 'title' field in user communication, not technical IDs. WORKFLOW: abap_objects_generator_list → abap_objects_generator_get_schema → abap_objects_generator_run */
    "mcp__adt-dev__abap_objects_generator_list": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
    }
    /** Validates and generates ABAP RAP objects (tables, CDS views, behavior definitions, service definitions/bindings). Uses abap_transport_get_request MCP tool to get TRANSPORT number. Creates complete RAP service for Fiori apps and OData clients. */
    "mcp__adt-dev__abap_objects_generator_run": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Generator ID from abap_objects_generator_list (e.g., 'x-ui-service', 'webapi-service') */
      generatorId: string
      /** JSON content matching abap_objects_generator_get_schema structure */
      content: string
      /** The package in which the generated objects should be created. $TMP if local. */
      packageName: string
      /** Use abap_transport_get_request MCP tool to get the transport number. */
      transportRequestNumber: string
      /** Reference object type ('TABL', 'DDLS', 'BDEF', etc.) or empty */
      referencedObjectType: string
      /** Referenced object name or empty */
      referencedObjectName: string
    }
    /** Get a list of all ABAP creatable objects supported by the destination. USE WHEN & TRIGGER PATTERNS: User requests creating new ABAP objects or RAP objects or listing all creatable ABAP object types. EXAMPLES: 'Create a Service Binding', 'Create an ABAP object', 'Create a RAP object', 'Create a Business Object', 'Create an ABAP Class'. TYPICAL WORKFLOW: abap_repository_list_creatable_types -> abap_object_get_creatable_type_detail -> abap_object_validate_creation -> abap_object_create. */
    "mcp__adt-dev__abap_repository_list_creatable_types": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
    }
    /** Search for development objects by name. */
    "mcp__adt-dev__abap_repository_search_object": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Object name pattern with * wildcards (for example, "CL_MY*", "*PRODUCT*"). */
      pattern: string
      /** Maximum number of results. */
      maximumResults?: number
      /** Optional object type filter (for example, CLAS, INTF). */
      objectTypes?: string[]
      /** Optional package filter. Restricts results to objects in these packages and their sub-packages. */
      packages?: string[]
    }
    /** Creates a new Transport Request relevant for given ABAP object. NEVER call this tool directly, always call abap_transport-get before to run validations.This is a tool for Transport Management (version control) in ABAP. */
    "mcp__adt-dev__abap_transport_create_request": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Identifies the ABAP object to operate on. May be URIs or Name+Type for modification, Name+Type+Package for creation */
      objectIdentifier: {
        /** Identifies the ABAP object to operate on. May be a URI, an AFF file name, or a 'Name + Type' tuple. Provide exactly one of: 'uri', 'objectName' (plus optional 'objectType'), or 'affFileName'. */
        objectIdentifier: {
          /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
          uri: string
        } | {
          /** ABAP object name (e.g. CL_MY_CLASS). */
          objectName: string
          /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
          objectType?: string
        } | {
          /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
          affFileName: string
        }
      } | {
        /** Name of ABAP object being created */
        objectName: string
        /** Type of ABAP object being created. Should be main type for creation, as used in creation tools. eg: 'CLAS/OC', 'DEVC/K' instead of 'CLAS', 'DEVC */
        objectType: string
        /** Package under which ABAP object is being created */
        developmentPackage: string
        /** Parent of a subobject, required for creation of subobjects like funtion includes. Empty most of the times. */
        parentObject?: string
        /** Indicates if package supports record changes. Property only relevant for package creation (type: DEVC/K) */
        supportsRecordChanges?: boolean
        /** The transport layer for the package. Property only relevant for package creation (type: DEVC/K) */
        transportLayer?: string
      }
      /** Indicates if the ABAP object is being created (true) or modified/deleted (false) */
      isCreation: boolean
      /** The short description of the Transport Request to be created */
      shortDescription: string
      /** CTS Project for which transport should be created */
      ctsProject?: string
      /** Change GUID, a property in Solution Manager enabled systems that could be mandatory based on configuration */
      changeGuid?: string
    }
    /** Does validations and displays relevant Transport Requests(TR) for the given ABAP object. Should ALWAYS be called for creation of ABAP objects. Should only be called for edits if transport assignment required.ALWAYS wait for user to choose either from listed TRs or to create a new TR. NEVER auto select one.This is a tool for Transport Management (version control) in ABAP. */
    "mcp__adt-dev__abap_transport_get_request": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Identifies the ABAP object to operate on. May be URIs or Name+Type for modification, Name+Type+Package for creation */
      objectIdentifier: {
        /** Identifies the ABAP object to operate on. May be a URI, an AFF file name, or a 'Name + Type' tuple. Provide exactly one of: 'uri', 'objectName' (plus optional 'objectType'), or 'affFileName'. */
        objectIdentifier: {
          /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
          uri: string
        } | {
          /** ABAP object name (e.g. CL_MY_CLASS). */
          objectName: string
          /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
          objectType?: string
        } | {
          /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
          affFileName: string
        }
      } | {
        /** Name of ABAP object being created */
        objectName: string
        /** Type of ABAP object being created. Should be main type for creation, as used in creation tools. eg: 'CLAS/OC', 'DEVC/K' instead of 'CLAS', 'DEVC */
        objectType: string
        /** Package under which ABAP object is being created */
        developmentPackage: string
        /** Parent of a subobject, required for creation of subobjects like funtion includes. Empty most of the times. */
        parentObject?: string
        /** Indicates if package supports record changes. Property only relevant for package creation (type: DEVC/K) */
        supportsRecordChanges?: boolean
        /** The transport layer for the package. Property only relevant for package creation (type: DEVC/K) */
        transportLayer?: string
      }
      /** Indicates if the ABAP object is being created (true) or modified/deleted (false). */
      isCreation: boolean
    }
    /** Generates a unified diff for all objects in a given transport request.Shows the differences between the current and previous versions of each object in the transport.PAGINATION: This tool processes objects in batches. Use 'next_cursor' from the responseto fetch subsequent batches. Continue until 'status' is 'completed'.Empty batches no changes are normal continue to next_cursor.This is a tool for Transport Management (version control) in ABAP. */
    "mcp__adt-dev__abap_transport_get_unified_diff": {
      /** ABAP system destination ID. Must match an active connection from list-destinations tool. */
      destination: string
      /** Transport request number (e.g., A4HK123456). */
      transportNumber: string
      /** Pagination cursor for fetching subsequent batches. Null or empty for the first request. Use next_cursor from previous response to get next batch. */
      cursor?: string
      /** Whether to ignore whitespace differences in the diff. Defaults to false. */
      ignoreWhitespace?: boolean
      /** Number of objects to process per batch. */
      pageSize: number
    }
    /** Runs ABAP Unit tests for a given set of ABAP objects. */
    "mcp__adt-dev__abap_unit_run_tests": {
      /** The ADT system destination. Specify either the exact destination ID or, as a fallback, the corresponding 3-character system ID. If a system ID is specified and multiple destinations match, the first matching destination is used. The destination must already be logged on before it can be used. */
      destination: string
      /** Array of ABAP objects to operate on. Per object, provide exactly one of: 'uri', 'objectName' (plus optional 'objectType'), or 'affFileName'. Flavors may be mixed within the array. */
      objectIdentifiers: Array<{
        /** Identifies an ABAP repository object. Pass whichever form you already have: 1) ADT URI: '/sap/bc/adt/...' or 'adt://<system>/sap/bc/adt/...' - preferred. 2) ADT Language Server URI: 'abap:/repotree-v1/<dest>/.../<file>' or 'flat:/<dest>/<file>', where <file> is an AFF file name. 3) Semantic File System (SFS) URI: 'semanticfs:/<dest>/.adt/<category>/<subpath>/<file>'. URIs must be encoded correctly (e.g. ` ` -> `%20`) */
        uri: string
      } | {
        /** ABAP object name (e.g. CL_MY_CLASS). */
        objectName: string
        /** ABAP object type code (e.g. CLAS, INTF, PROG). Optional; if omitted, the object is looked up by name only. */
        objectType?: string
      } | {
        /** ABAP File Format (AFF) file name, of the form '<object_name>.<type>.<ext>' (e.g. 'cl_my_class.clas.abap', 'cl_my_class.clas.json', 'cl_my_class.clas.testclasses.abap'). Returned by the tools 'abap_object_list_file_uris' and 'abap_object_get_aff_specification'. Many more suffixes exist for other object types. */
        affFileName: string
      }>
    }
  }
}
