module niytri/agent

go 1.22

require (
	github.com/go-ole/go-ole v1.3.0
	github.com/yusufpapurcu/wmi v1.2.4
	golang.org/x/sys v0.30.0
)

replace (
	github.com/go-ole/go-ole => ../third_party/go-ole
	github.com/yusufpapurcu/wmi => ../third_party/wmi
	golang.org/x/sys => ../third_party/sys
)
